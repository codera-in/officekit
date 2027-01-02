use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
#[cfg(target_os = "macos")]
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::{Emitter, Manager, RunEvent, State};
#[cfg(target_os = "macos")]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Builder as GlobalShortcutBuilder, ShortcutState};
use tauri_plugin_shell::process::CommandEvent;
#[cfg(test)]
use tauri_plugin_shell::process::TerminatedPayload;
use tauri_plugin_shell::ShellExt;
use uuid::Uuid;

#[tauri::command]
#[allow(deprecated)]
fn open_network_settings(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let target = if cfg!(target_os = "macos") {
            "x-apple.systempreferences:com.apple.Network-Settings.extension"
        } else {
            "ms-settings:network"
        };
        return app
            .shell()
            .open(target, None)
            .map_err(|error| error.to_string());
    }
    #[cfg(target_os = "linux")]
    {
        for (program, argument) in [
            ("/usr/bin/gnome-control-center", Some("network")),
            ("/usr/bin/nm-connection-editor", None),
        ] {
            if std::path::Path::new(program).is_file() {
                let mut command = std::process::Command::new(program);
                if let Some(argument) = argument {
                    command.arg(argument);
                }
                command.spawn().map_err(|error| error.to_string())?;
                return Ok(());
            }
        }
        return Err("Network settings are not available on this desktop environment.".into());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    Err("Network settings are not supported on this platform.".into())
}

#[tauri::command]
#[allow(deprecated)]
fn open_cloudflare_speed_test(app: tauri::AppHandle) -> Result<(), String> {
    app.shell()
        .open("https://speed.cloudflare.com/", None)
        .map_err(|error| error.to_string())
}

const CHECKOUT_PAGE_URL: &str = "https://officekit.app/buy";

// Opens the public checkout page. The URL is fixed here, so the webview cannot choose what opens.
#[tauri::command]
#[allow(deprecated)]
fn open_checkout_page(app: tauri::AppHandle) -> Result<(), String> {
    app.shell()
        .open(CHECKOUT_PAGE_URL, None)
        .map_err(|error| error.to_string())
}

const LICENSE_RESET_PAGE_URL: &str = "https://officekit.app/reset";

// Opens the licence reset page for a Mac whose licence was removed. The URL is fixed here.
#[tauri::command]
#[allow(deprecated)]
fn open_license_reset_page(app: tauri::AppHandle) -> Result<(), String> {
    app.shell()
        .open(LICENSE_RESET_PAGE_URL, None)
        .map_err(|error| error.to_string())
}

/// Start downloading a new installer. Returns at once; the dialog polls `update_download_status`.
#[tauri::command]
fn update_download_start(
    app: tauri::AppHandle,
    state: State<'_, update_download::UpdateDownloadState>,
    version: String,
    url: String,
    sha256: String,
    size: u64,
) -> Result<(), String> {
    let request = update_download::validate_request(&version, &url, &sha256, size)
        .map_err(|error| error.message().to_string())?;
    let directory = app
        .path()
        .download_dir()
        .map_err(|_| update_download::UpdateError::Disk.message().to_string())?;
    state
        .begin(&request)
        .map_err(|error| error.message().to_string())?;
    let handle = app.clone();
    std::thread::spawn(move || {
        let state = handle.state::<update_download::UpdateDownloadState>();
        let total = request.size;
        let result = update_download::download_installer(
            &request,
            &directory,
            state.cancel_flag(),
            |received| state.progress(&request.version, received, total),
        );
        state.finish(&request.version, result);
    });
    Ok(())
}

#[tauri::command]
fn update_download_status(
    state: State<'_, update_download::UpdateDownloadState>,
) -> update_download::UpdateStatus {
    state.status()
}

#[tauri::command]
fn update_download_cancel(state: State<'_, update_download::UpdateDownloadState>) {
    state.cancel();
}

/// Open (`reveal` false) or show in Finder (`reveal` true) the installer this app downloaded and verified.
/// The path comes from the download state, never from the webview.
#[tauri::command]
fn update_installer_open(
    state: State<'_, update_download::UpdateDownloadState>,
    reveal: bool,
) -> Result<(), String> {
    let path = state
        .ready_path()
        .ok_or_else(|| "There is no verified installer to open.".to_string())?;
    #[cfg(target_os = "macos")]
    {
        let mut command = std::process::Command::new("/usr/bin/open");
        if reveal {
            command.arg("-R");
        }
        return command
            .arg(&path)
            .spawn()
            .map(|_| ())
            .map_err(|_| "OfficeKit could not open the installer.".to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, reveal);
        Err("Opening the installer is only supported on macOS.".to_string())
    }
}
#[cfg(target_os = "macos")]
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

use crate::dictation::{
    accessibility_permission_from_code, microphone_permission_from_code, model_cache_directory,
    model_delete_allowed, model_files_present_for, model_switch_allowed,
    paste_native_error_from_code, request_prepare, validate_custom_hotkey, validate_dictionary,
    validate_paste_text, AccessibilityPermission, DictationCustomHotkey, DictationHotkeyKey,
    DictationModel, HotkeyState, MicrophonePermission, ModelState, PasteNativeError,
    PrepareDecision,
};
#[cfg(target_os = "macos")]
use crate::dictation::{
    capture_start_allowed, capture_start_error_from_code, capture_stop_error_from_code,
    collect_audio_samples, dictation_preview_range, hotkey_monitor_start_error_from_code,
    merge_qwen3_transcript_chunks, mic_signal_from_code, mic_start_failure, transition_hotkey,
    validate_transcript, CaptureStartError, CaptureStopError, HotkeyAction, HotkeyEvent,
    HotkeyMonitorStartError, MicSignal, MicStartFailure, DICTATION_SAMPLE_RATE, MIC_START_TIMEOUT,
};
use crate::license_client::{
    activate_license, configured_license_api_base_url, current_license_status, deactivate_license,
    parse_pinned_keyring, ActiveLicenseStatus, HttpActivationApi, LicenseClientError,
    MacKeychainLicenseStore,
};
use crate::license_gate::{CheckInKeys, CheckInRun, LicenseGate, LockState};

#[cfg(target_os = "macos")]
use fluidaudio_rs::FluidAudio;

#[cfg(target_os = "macos")]
enum DictationEngine {
    Fluid(FluidAudio),
    Whisper(WhisperContext),
    Tiny(tiny_asr::Engine),
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn officekit_dictation_microphone_permission_status() -> i32;
    fn officekit_dictation_has_audio_input() -> i32;
    fn officekit_dictation_request_microphone_permission() -> i32;
    fn officekit_dictation_start_capture() -> i32;
    fn officekit_dictation_capture_signal_state() -> i32;
    fn officekit_dictation_discard_silent_capture();
    fn officekit_dictation_release_warm_microphone();
    fn officekit_dictation_set_mic_ready(ready_sound: i32, keep_seconds: i32) -> i32;
    fn officekit_dictation_start_meeting_capture(capture_system_audio: i32) -> i32;
    fn officekit_dictation_stop_capture() -> i32;
    fn officekit_dictation_sample_count() -> u64;
    fn officekit_dictation_copy_samples(destination: *mut f32, capacity: u64) -> u64;
    fn officekit_dictation_copy_samples_range(
        destination: *mut f32,
        offset: u64,
        capacity: u64,
    ) -> u64;
    fn officekit_dictation_clear_samples();
    fn officekit_dictation_accessibility_status() -> i32;
    fn officekit_macos_version() -> i32;
    fn officekit_dictation_request_accessibility_permission() -> i32;
    fn officekit_dictation_screen_recording_permission_status() -> i32;
    fn officekit_dictation_request_screen_recording_permission() -> i32;
    fn officekit_dictation_start_hotkey_monitor(
        key_id: i32,
        key_code: i32,
        modifier_mask: i32,
    ) -> i32;
    fn officekit_dictation_stop_hotkey_monitor();
    fn officekit_dictation_hotkey_key_pressed() -> i32;
    fn officekit_dictation_paste_text(text: *const u8, length: u64) -> i32;
    fn officekit_dictation_paste_session(text: *const u8, length: u64, generation: u64) -> i32;
    fn officekit_dictation_focus_context(
        include_field_text: i32,
        output: *mut u8,
        capacity: u64,
    ) -> i64;
    fn officekit_dictation_polish_available() -> i32;
    fn officekit_dictation_polish_status() -> i32;
    fn officekit_dictation_language_suggestion(
        input: *const u8,
        length: u64,
        focus: i32,
        output: *mut u8,
        capacity: u64,
        timeout_milliseconds: u64,
    ) -> i64;
    fn officekit_dictation_polish(
        input: *const u8,
        length: u64,
        output: *mut u8,
        capacity: u64,
        timeout_milliseconds: u64,
    ) -> i64;
    fn officekit_dictation_overlay_begin() -> u64;
    fn officekit_dictation_overlay_generation() -> u64;
    fn officekit_dictation_overlay_valid(generation: u64) -> i32;
    fn officekit_dictation_overlay_processing(generation: u64);
    fn officekit_dictation_overlay_transcript(text: *const u8, length: u64, generation: u64);
    fn officekit_dictation_overlay_finish(generation: u64);
    fn officekit_dictation_overlay_fail(text: *const u8, length: u64, generation: u64);
    fn officekit_dictation_default_input_name(buffer: *mut u8, capacity: i32) -> i32;
    fn officekit_dictation_coach_speech_seconds() -> f64;
    fn officekit_dictation_coach_is_active() -> i32;
    fn officekit_dictation_coach_start_for_dictation() -> i32;
    fn officekit_dictation_coach_start_for_meeting() -> i32;
    fn officekit_dictation_coach_set_close_callback(callback: extern "C" fn());
    fn officekit_dictation_coach_set_menu_callback(callback: extern "C" fn(i32));
    fn officekit_dictation_coach_menu_toggle();
    fn officekit_dictation_coach_drain_window(
        destination: *mut f32,
        capacity: u64,
        speech_seconds: *mut f64,
    ) -> u64;
    fn officekit_dictation_coach_window_sample_count() -> u64;
    fn officekit_dictation_coach_cue(text: *const u8, length: u64, generation: u64);
    fn officekit_dictation_coach_pace(
        pace_wpm: u16,
        target_min: u16,
        target_max: u16,
        generation: u64,
    );
    fn officekit_dictation_coach_pitch_stats(median_hz: u16, range_hz: u16, generation: u64);
    fn officekit_screenshot_shortcut_configure(choice: i32, callback: extern "C" fn()) -> i32;
}

#[cfg(target_os = "macos")]
static SPEECH_COACH_LANGUAGE_SUGGESTION_PENDING: AtomicBool = AtomicBool::new(false);

const BACKEND_ADDRESS: &str = "127.0.0.1:8000";
/// The first launch of a freshly installed sidecar takes about 30 s on macOS while the system
/// scans the new binary, so this must stay well above that or the app aborts at launch.
const BACKEND_CONNECT_TIMEOUT: Duration = Duration::from_millis(150);
const MAX_HEALTH_RESPONSE_BYTES: usize = 16 * 1024;
const BACKEND_VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(target_os = "macos")]
fn should_keep_background_after_main_window_close(window_label: &str) -> bool {
    window_label == "main"
}

#[cfg(target_os = "macos")]
fn should_show_main_window_after_reopen(
    has_visible_windows: bool,
    companion_hid_recently: bool,
) -> bool {
    !has_visible_windows && !companion_hid_recently
}

mod agent_session;
mod agent_settings;
mod app_settings;
mod backend;
mod backend_process;
mod call_detect;
mod capture_bar;
mod clipboard_store;
mod clipboard_text;
mod coach_grammar;
mod coach_rules;
mod coach_workspace;
mod color_sampler;
mod companion_position;
mod crash_restart;
mod desktops;
mod dictation;
mod dictation_cleanup;
mod dictation_quality;
mod ergonomics;
mod ergonomics_access;
#[cfg(test)]
#[path = "../../tests/ergonomics-access.rs"]
mod ergonomics_access_tests;
mod external_link;
mod file_intake_catalogue;
mod folder_publish;
mod folder_watches;
mod gateway;
mod global_clipboard;
mod global_desktop;
mod headphone_motion;
mod intro_film;
mod invoice_native;
mod launcher_apps;
mod launcher_widgets;
mod license_checkin;
mod license_client;
mod license_gate;
#[cfg(test)]
mod license_guard_tests;
mod licensing;
mod media_pipelines;
mod media_worker;
mod meeting_calendar;
mod meeting_notes;
#[cfg(target_os = "macos")]
mod meeting_recorder;
mod meeting_result;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod meeting_spool;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod meeting_turns;
mod menu_stats;
mod model_download;
mod native_glass;
mod network_reach;
mod own_routes;
mod panic_log;
mod quick_pause;
mod quit_guard;
mod raw_audio;
mod release_feed;
mod remove_background;
mod speech_coach;
mod speech_model;
mod storage_auto;
mod support_ticket;
mod system_hardware;
#[cfg(target_os = "macos")]
mod system_native;
#[cfg(target_os = "macos")]
mod system_processes;
mod system_sensors;
#[cfg(target_os = "macos")]
mod system_stats;
#[cfg(test)]
mod test_keys;
pub mod tiny_asr;
mod tool_search;
#[cfg(target_os = "macos")]
mod transcription_watch;
mod update_check;
mod update_download;
mod update_install;
mod window_manager;
mod window_runtime;
mod workspace_native;
pub use dictation::{
    nemotron_language, sensevoice_language_index, transcribe_qwen3_chunks,
    transcribe_sensevoice_chunks,
};

struct BackendApiToken(String);
/// What agents use instead of the API token.
struct AgentToken(String);
/// Where the app's own calls to Python go. A call there starts Python when it is not running.
struct BackendApiAddress(SocketAddr);
/// The address the page uses.
struct GatewayAddress(SocketAddr);
const WINDOW_MIN_WIDTH: f64 = 1100.0;
const WINDOW_MIN_HEIGHT: f64 = 760.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct WindowBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Where one of the window manager's layouts puts OfficeKit's own window, in physical pixels.
fn snap_target_bounds(
    action: &str,
    area: WindowBounds,
    current: WindowBounds,
    gap: i64,
) -> Option<WindowBounds> {
    let rect = |bounds: WindowBounds| {
        window_manager::Rect::new(
            bounds.x.into(),
            bounds.y.into(),
            bounds.width.into(),
            bounds.height.into(),
        )
    };
    let target = window_manager::layout(action, rect(area), rect(current), gap)?;
    Some(WindowBounds {
        x: target.x.try_into().ok()?,
        y: target.y.try_into().ok()?,
        width: target.w.try_into().ok()?,
        height: target.h.try_into().ok()?,
    })
}

fn move_to_monitor_bounds(current: WindowBounds, area: WindowBounds) -> WindowBounds {
    let width = current.width.min(area.width);
    let height = current.height.min(area.height);
    WindowBounds {
        x: area
            .x
            .saturating_add(((area.width - width) / 2).min(i32::MAX as u32) as i32),
        y: area
            .y
            .saturating_add(((area.height - height) / 2).min(i32::MAX as u32) as i32),
        width,
        height,
    }
}

fn edge_snap_action(
    window: WindowBounds,
    area: WindowBounds,
    threshold: u32,
) -> Option<&'static str> {
    let right_delta =
        i64::from(window.x) + i64::from(window.width) - i64::from(area.x) - i64::from(area.width);
    let bottom_delta =
        i64::from(window.y) + i64::from(window.height) - i64::from(area.y) - i64::from(area.height);
    let near_left = (i64::from(window.x) - i64::from(area.x)).abs() <= i64::from(threshold);
    let near_right = right_delta.abs() <= i64::from(threshold);
    let near_top = (i64::from(window.y) - i64::from(area.y)).abs() <= i64::from(threshold);
    let near_bottom = bottom_delta.abs() <= i64::from(threshold);
    match (near_left || near_right, near_top || near_bottom) {
        (true, true) => match (near_left, near_top) {
            (true, true) => Some("top-left"),
            (false, true) => Some("top-right"),
            (true, false) => Some("bottom-left"),
            (false, false) => Some("bottom-right"),
        },
        (true, false) => Some(if near_left { "left-half" } else { "right-half" }),
        (false, true) => Some(if near_top { "top-half" } else { "bottom-half" }),
        (false, false) => None,
    }
}

fn edge_snap_should_apply(
    enabled: bool,
    generation: u64,
    current_generation: u64,
    preview_action: Option<&str>,
    action: &str,
) -> bool {
    enabled && generation == current_generation && preview_action == Some(action)
}

#[derive(Default)]
struct WindowSnapState {
    previous_bounds: Mutex<BTreeMap<String, WindowBounds>>,
    edge_enabled: AtomicBool,
    move_generation: AtomicU64,
    auto_snap_suppression_until: Mutex<Option<Instant>>,
    preview_action: Mutex<Option<String>>,
}

/// Runs a layout once the window has left full screen. macOS animates that, and a frame set in the
/// meantime is overridden, so this waits (off the main thread) until the window has stopped changing.
fn snap_after_fullscreen(window: &tauri::WebviewWindow, action: &str) -> Result<(), String> {
    window
        .set_fullscreen(false)
        .map_err(|_| "Could not exit fullscreen mode".to_string())?;
    let (window, action) = (window.clone(), action.to_string());
    thread::spawn(move || {
        let mut last = None;
        for _ in 0..25 {
            thread::sleep(Duration::from_millis(100));
            let size = window.outer_size().ok();
            if !window.is_fullscreen().unwrap_or(false) && size.is_some() && size == last {
                break;
            }
            last = size;
        }
        if window.is_fullscreen().unwrap_or(false) {
            return;
        }
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            let state = target.state::<WindowSnapState>();
            let _ = window_snap_action(&target, &state, &action);
        });
    });
    Ok(())
}

/// On macOS a maximized window takes a new frame as it is; unmaximizing first animates and then
/// overrides that frame.
fn unmaximize_before_snap(window: &tauri::WebviewWindow) -> Result<(), String> {
    if cfg!(not(target_os = "macos")) && window.is_maximized().unwrap_or(false) {
        window
            .unmaximize()
            .map_err(|_| "Could not prepare the window for snapping".to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn window_snap(
    window: tauri::WebviewWindow,
    state: State<'_, WindowSnapState>,
    action: String,
) -> Result<(), String> {
    window_snap_action(&window, &state, &action)
}

#[tauri::command]
fn window_snap_set_edge_enabled(state: State<'_, WindowSnapState>, enabled: bool) {
    state.edge_enabled.store(enabled, Ordering::Relaxed);
}

fn window_snap_action(
    window: &tauri::WebviewWindow,
    state: &WindowSnapState,
    action: &str,
) -> Result<(), String> {
    let label = window.label().to_string();
    let monitor_move = match action {
        "next-display" => Some(1isize),
        "previous-display" => Some(-1isize),
        _ => None,
    };
    if !window_manager::LAYOUTS.contains(&action) {
        return Err("Choose a supported window layout".to_string());
    }
    if window.is_fullscreen().unwrap_or(false) {
        return snap_after_fullscreen(window, action);
    }

    let current_position = window
        .outer_position()
        .map_err(|_| "Could not read this window's position".to_string())?;
    let current_outer_size = window
        .outer_size()
        .map_err(|_| "Could not read this window's size".to_string())?;
    let current_bounds = WindowBounds {
        x: current_position.x,
        y: current_position.y,
        width: current_outer_size.width,
        height: current_outer_size.height,
    };

    if action == "restore" {
        unmaximize_before_snap(window)?;
        let bounds = state
            .previous_bounds
            .lock()
            .map_err(|_| "Window snapping state is unavailable".to_string())?
            .get(&label)
            .copied()
            .ok_or_else(|| "There is no earlier window size to restore".to_string())?;
        apply_window_bounds(window, bounds, true)?;
        state
            .previous_bounds
            .lock()
            .map_err(|_| "Window snapping state is unavailable".to_string())?
            .remove(&label);
        return Ok(());
    }

    save_window_bounds(window, state)?;
    unmaximize_before_snap(window)?;

    let target = if let Some(direction) = monitor_move {
        let monitors = window
            .available_monitors()
            .map_err(|_| "Could not identify the available screens".to_string())?;
        if monitors.len() < 2 {
            return Err("Connect another screen to move OfficeKit between screens".to_string());
        }
        let current_monitor = window
            .current_monitor()
            .map_err(|_| "Could not identify this screen".to_string())?
            .or(window
                .primary_monitor()
                .map_err(|_| "Could not identify this screen".to_string())?)
            .ok_or_else(|| "No screen is available".to_string())?;
        let current_index = monitors
            .iter()
            .position(|monitor| {
                monitor.position() == current_monitor.position()
                    && monitor.size() == current_monitor.size()
            })
            .unwrap_or(0);
        let destination_index =
            (current_index as isize + direction).rem_euclid(monitors.len() as isize) as usize;
        let area = *monitors[destination_index].work_area();
        move_to_monitor_bounds(
            current_bounds,
            WindowBounds {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width,
                height: area.size.height,
            },
        )
    } else {
        let monitor = window
            .current_monitor()
            .map_err(|_| "Could not identify this screen".to_string())?
            .or(window
                .primary_monitor()
                .map_err(|_| "Could not identify this screen".to_string())?)
            .ok_or_else(|| "No screen is available for window snapping".to_string())?;
        let area = *monitor.work_area();
        let gap = global_desktop::current_settings(window.app_handle()).window_gap;
        let gap = f64::from(gap);
        snap_target_bounds(
            action,
            WindowBounds {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width,
                height: area.size.height,
            },
            current_bounds,
            (gap * monitor.scale_factor()).round() as i64,
        )
        .ok_or_else(|| "Choose a supported window layout".to_string())?
    };
    if let Ok(mut suppress) = state.auto_snap_suppression_until.lock() {
        *suppress = Some(Instant::now() + Duration::from_millis(900));
    }
    apply_window_bounds(window, target, false)
}

/// Only the main window snaps to screen edges; panels such as Quick controls are placed against
/// the top of the screen by the app and must keep their own size.
fn window_snaps_to_edges(label: &str) -> bool {
    label == "main"
}

fn handle_window_moved(window: &tauri::WebviewWindow) {
    if !window_snaps_to_edges(window.label()) {
        return;
    }
    let app = window.app_handle().clone();
    let state = app.state::<WindowSnapState>();
    if !state.edge_enabled.load(Ordering::Relaxed) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    if state
        .auto_snap_suppression_until
        .lock()
        .ok()
        .and_then(|guard| *guard)
        .is_some_and(|until| until > Instant::now())
    {
        return;
    }
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let Ok(position) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    let area = *monitor.work_area();
    let bounds = WindowBounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    };
    let action = edge_snap_action(
        bounds,
        WindowBounds {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
        },
        20,
    )
    .map(str::to_string);
    let changed = state
        .preview_action
        .lock()
        .ok()
        .is_some_and(|mut previous| {
            if *previous == action {
                false
            } else {
                *previous = action.clone();
                true
            }
        });
    if changed {
        let _ = window.emit(
            "window-snap-preview",
            serde_json::json!({ "action": action }),
        );
    }
    let Some(action) = action else {
        return;
    };
    let generation = state.move_generation.fetch_add(1, Ordering::Relaxed) + 1;
    let label = window.label().to_string();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(240));
        let state = app.state::<WindowSnapState>();
        let preview_action = state
            .preview_action
            .lock()
            .ok()
            .and_then(|action| action.clone());
        if !edge_snap_should_apply(
            state.edge_enabled.load(Ordering::Relaxed),
            generation,
            state.move_generation.load(Ordering::Relaxed),
            preview_action.as_deref(),
            &action,
        ) {
            return;
        }
        if let Some(window) = app.get_webview_window(&label) {
            if let Ok(mut suppress) = state.auto_snap_suppression_until.lock() {
                *suppress = Some(Instant::now() + Duration::from_millis(900));
            }
            let _ = window_snap_action(&window, &state, &action);
            if let Ok(mut preview) = state.preview_action.lock() {
                *preview = None;
            }
            let _ = window.emit("window-snap-preview", serde_json::json!({ "action": null }));
        }
    });
}

fn save_window_bounds(
    window: &tauri::WebviewWindow,
    state: &WindowSnapState,
) -> Result<(), String> {
    let position = window
        .outer_position()
        .map_err(|_| "Could not read this window's position".to_string())?;
    let size = window
        .outer_size()
        .map_err(|_| "Could not read this window's size".to_string())?;
    state
        .previous_bounds
        .lock()
        .map_err(|_| "Window snapping state is unavailable".to_string())?
        .entry(window.label().to_string())
        .or_insert(WindowBounds {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
        });
    Ok(())
}

fn apply_window_bounds(
    window: &tauri::WebviewWindow,
    bounds: WindowBounds,
    restore_minimum: bool,
) -> Result<(), String> {
    let outer = window
        .outer_size()
        .map_err(|_| "Could not read this window's size".to_string())?;
    let inner = window
        .inner_size()
        .map_err(|_| "Could not read this window's content size".to_string())?;
    let frame_width = outer.width.saturating_sub(inner.width);
    let frame_height = outer.height.saturating_sub(inner.height);
    if restore_minimum {
        window
            .set_min_size(Some(tauri::LogicalSize::new(
                WINDOW_MIN_WIDTH,
                WINDOW_MIN_HEIGHT,
            )))
            .map_err(|_| "Could not restore the window's minimum size".to_string())?;
    } else {
        window
            .set_min_size(None::<tauri::LogicalSize<f64>>)
            .map_err(|_| "Could not prepare the window for snapping".to_string())?;
    }
    window
        .set_size(tauri::PhysicalSize::new(
            bounds.width.saturating_sub(frame_width).max(1),
            bounds.height.saturating_sub(frame_height).max(1),
        ))
        .map_err(|_| "The window could not fit that layout on this screen".to_string())?;
    window
        .set_position(tauri::PhysicalPosition::new(bounds.x, bounds.y))
        .map_err(|_| "The window could not move to that layout".to_string())
}

/// Opens the local API's port and keeps it until exit: the usual one, or another when it is taken.
fn bind_gateway_from(preferred: SocketAddr) -> std::io::Result<TcpListener> {
    if TcpStream::connect_timeout(&preferred, BACKEND_CONNECT_TIMEOUT).is_err() {
        if let Ok(listener) = TcpListener::bind(preferred) {
            return Ok(listener);
        }
    }
    TcpListener::bind("127.0.0.1:0")
}

fn license_public_keys() -> Result<BTreeMap<String, String>, LicenseClientError> {
    parse_pinned_keyring(option_env!("OFFICEKIT_LICENSE_PUBLIC_KEYS_JSON").unwrap_or("{}"))
}

fn license_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

#[tauri::command]
fn license_status() -> Result<Option<ActiveLicenseStatus>, String> {
    let keys = license_public_keys().map_err(|error| error.public_message().to_string())?;
    current_license_status(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "System time is unavailable".to_string())?
            .as_secs(),
        &keys,
        &MacKeychainLicenseStore::new(),
        &MacKeychainLicenseStore::new(),
    )
    .map_err(|error| error.public_message().to_string())
}

/// Lock state for the locked-app UI: one lowercase word, no email, key, ids or dates.
#[tauri::command]
fn license_state(gate: State<'_, LicenseGate>) -> LockState {
    license_gate::reported_state(
        gate.state(unix_now()),
        license_gate::dev_unlock_enabled(std::env::var("OFFICEKIT_DEV_UNLOCK").ok().as_deref()),
    )
}

/// Seconds since the epoch, or `None` when the system clock is unreadable. The gate treats
/// `None` as "cannot check expiry" and denies paid work (fail closed).
fn unix_now() -> Option<u64> {
    license_gate::epoch_seconds(std::time::SystemTime::now())
}

/// Runs a check-in with the configured licence service, through the gate (which applies the answer).
/// `None` when the service is not configured in this build.
fn license_check_in(
    gate: &LicenseGate,
    now_epoch: u64,
    force: bool,
    keys: &BTreeMap<String, String>,
    device_key: &MacKeychainLicenseStore,
    store: &mut MacKeychainLicenseStore,
    client: &backend_process::PythonProcess,
) -> Option<CheckInRun> {
    let base_url = configured_license_api_base_url().ok()?;
    let mut api = HttpActivationApi::new(base_url).ok()?;
    let verify = CheckInKeys {
        pinned_public_keys: keys,
        device_key,
    };
    Some(gate.check_in_from_store(now_epoch, force, verify, store, &mut api, client))
}

/// Verify the Keychain receipt and push the result to the sidecar (startup, after activation,
/// and every 15 minutes). The local push goes first, so a slow network never holds Pro tools
/// back; a check-in that is due runs after it and pushes or clears again itself when its answer
/// changes anything, so a removal still lands on this same tick. Never panics; returns false
/// when the push failed so the caller can retry on a short backoff.
fn license_push_tick(gate: &LicenseGate, client: &backend_process::PythonProcess) -> bool {
    let keys = license_public_keys().unwrap_or_default();
    let device_key = MacKeychainLicenseStore::new();
    let mut store = MacKeychainLicenseStore::new();
    let now = unix_now();
    let mut pushed = license_gate::tick_from_store(gate, client, now, &keys, &device_key, &store);
    if let Some(now_epoch) = now {
        let run = license_check_in(
            gate,
            now_epoch,
            false,
            &keys,
            &device_key,
            &mut store,
            client,
        );
        gate.record_high_water(now_epoch, &mut store);
        // A check-in that changed anything pushed or cleared on its own; push once more so a
        // failure there takes the short backoff rather than waiting for the next tick.
        if matches!(run, Some(CheckInRun::Applied)) {
            pushed = license_gate::tick_from_store(gate, client, now, &keys, &device_key, &store);
        }
    }
    pushed
}

/// True while the licence is live, or in a development build unlocked on purpose.
fn paid_features_unlocked<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    license_gate::dev_unlock_enabled(std::env::var("OFFICEKIT_DEV_UNLOCK").ok().as_deref())
        || app
            .try_state::<LicenseGate>()
            .is_some_and(|gate| license_gate::require_paid(&gate, unix_now()).is_ok())
}

/// "Check now" on the badge: a check-in at once, whatever the schedule. Returns the lock state it
/// leaves, so the webview can show the result. A failed check says so and changes nothing.
#[tauri::command]
async fn license_check_now(
    gate: State<'_, LicenseGate>,
    push: State<'_, LicensePushClient>,
) -> Result<LockState, String> {
    let keys = license_public_keys().map_err(|error| error.public_message().to_string())?;
    let gate = gate.inner().clone();
    let push_client = push.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let now_epoch = unix_now().ok_or_else(|| "System time is unavailable".to_string())?;
        let device_key = MacKeychainLicenseStore::new();
        let mut store = MacKeychainLicenseStore::new();
        let outcome = license_check_in(
            &gate,
            now_epoch,
            true,
            &keys,
            &device_key,
            &mut store,
            &push_client,
        );
        license_gate::check_now_reply(outcome)
            .map(|()| gate.state(now_epoch))
            .map_err(str::to_string)
    })
    .await
    .map_err(|_| "The licence check could not be completed".to_string())?
}

/// Read the Keychain receipt into the native gate before any webview exists, so a licensed
/// user is never `Checking` when the webview's startup calls arrive.
fn license_startup_check(gate: &LicenseGate) {
    let keys = license_public_keys().unwrap_or_default();
    let store = MacKeychainLicenseStore::new();
    license_gate::check_from_store(gate, unix_now(), &keys, &store, &store);
}

struct LicensePushClient(Arc<backend_process::PythonProcess>);

#[tauri::command]
async fn license_activate(
    gate: State<'_, LicenseGate>,
    push: State<'_, LicensePushClient>,
    email: String,
    license_key: String,
) -> Result<ActiveLicenseStatus, String> {
    let keys = license_public_keys().map_err(|error| error.public_message().to_string())?;
    let api_base_url = configured_license_api_base_url()
        .map_err(|error| error.public_message().to_string())?
        .to_string();
    let gate = gate.inner().clone();
    let push_client = push.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let now_epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "System time is unavailable".to_string())?
            .as_secs();
        let device_key = MacKeychainLicenseStore::new();
        let mut receipt_store = MacKeychainLicenseStore::new();
        let mut api = HttpActivationApi::new(&api_base_url)
            .map_err(|error| error.public_message().to_string())?;
        // Under the gate's cycle lock, so a check-in or high-water write cannot overwrite it.
        let status = gate
            .with_cycle(|| {
                activate_license(
                    &email,
                    &license_key,
                    license_platform(),
                    env!("CARGO_PKG_VERSION"),
                    now_epoch,
                    &keys,
                    &mut api,
                    &device_key,
                    &mut receipt_store,
                )
            })
            .map_err(|error| error.public_message().to_string())?;
        // Unlock the native gate and the sidecar before the UI proceeds. A failed push does not
        // fail the activation; it is retried on a short bounded backoff, then by the scheduler.
        if !license_push_tick(&gate, &push_client) {
            thread::spawn(move || {
                license_gate::retry_failed_push(thread::sleep, || {
                    license_push_tick(&gate, &push_client)
                });
            });
        }
        Ok(status)
    })
    .await
    .map_err(|_| "License activation could not be completed".to_string())?
}

/// Frees this Mac's seat, then locks. The email and licence key are typed again because the app
/// never stores them. The receipt is removed only after the server answered, so a failure leaves
/// the Mac activated.
#[tauri::command]
async fn license_deactivate(
    gate: State<'_, LicenseGate>,
    push: State<'_, LicensePushClient>,
    email: String,
    license_key: String,
) -> Result<(), String> {
    let keys = license_public_keys().map_err(|error| error.public_message().to_string())?;
    let api_base_url = configured_license_api_base_url()
        .map_err(|error| error.public_message().to_string())?
        .to_string();
    let gate = gate.inner().clone();
    let push_client = push.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let now_epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "System time is unavailable".to_string())?
            .as_secs();
        let device_key = MacKeychainLicenseStore::new();
        let mut receipt_store = MacKeychainLicenseStore::new();
        let mut api = HttpActivationApi::new(&api_base_url)
            .map_err(|error| error.public_message().to_string())?;
        // Under the gate's cycle lock, so a retry or high-water write cannot bring the receipt back.
        gate.with_cycle(|| {
            deactivate_license(
                &email,
                &license_key,
                now_epoch,
                &keys,
                &mut api,
                &device_key,
                &mut receipt_store,
            )
        })
        .map_err(|error| error.public_message().to_string())?;
        // Lock the native gate and clear the sidecar even when there was no receipt to remove.
        gate.clear(license_gate::LockState::Locked, &*push_client)
            .map_err(|_| "OfficeKit could not lock after deactivating. Restart it.".to_string())
    })
    .await
    .map_err(|_| "License deactivation could not be completed".to_string())?
}

fn command_output_field(program: &str, args: &[&str]) -> String {
    std::process::Command::new(program)
        .args(args)
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .unwrap_or_default()
}

fn support_device_info(data_dir: &std::path::Path) -> support_ticket::DeviceInfo {
    let os = command_output_field("/usr/bin/sw_vers", &["-productVersion"]);
    let model = command_output_field("/usr/sbin/sysctl", &["-n", "hw.model"]);
    let license_hash = license_public_keys().ok().and_then(|keys| {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_secs();
        current_license_status(
            now,
            &keys,
            &MacKeychainLicenseStore::new(),
            &MacKeychainLicenseStore::new(),
        )
        .ok()
        .flatten()
        .map(|status| {
            support_ticket::sha256_hex(&format!("officekit-license:{}", status.activation_id))
        })
    });
    support_ticket::DeviceInfo {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os_version: format!(
            "macOS {}",
            support_ticket::sanitize_field(&os, "unknown", 20, ".")
        ),
        model: support_ticket::sanitize_field(&model, "Mac", 40, ",._-"),
        device_hash: support_ticket::install_hash(data_dir),
        license_hash,
    }
}

/// Sends a report to OfficeKit support and returns its reference. Exempt from the licence gate so
/// a locked or expired Mac can still ask for help.
#[tauri::command]
async fn support_ticket_submit(
    app: tauri::AppHandle,
    draft: support_ticket::TicketDraft,
) -> Result<String, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "OfficeKit could not find its data folder".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let info = support_device_info(&data_dir);
        let mut api = support_ticket::HttpSupportApi::new()
            .map_err(|error| error.public_message().to_string())?;
        support_ticket::submit_ticket(&draft, &info, &mut api, &data_dir, unix_now().unwrap_or(0))
            .map_err(|error| error.public_message().to_string())
    })
    .await
    .map_err(|_| {
        support_ticket::SupportError::Unavailable
            .public_message()
            .to_string()
    })?
}

/// Reports tickets that were fixed in a release since the last check, each once.
#[tauri::command]
async fn support_ticket_updates(
    app: tauri::AppHandle,
) -> Result<Vec<support_ticket::FixedNotice>, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "OfficeKit could not find its data folder".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut api = support_ticket::HttpSupportApi::new()
            .map_err(|error| error.public_message().to_string())?;
        Ok(support_ticket::collect_updates(
            &mut api,
            &data_dir,
            unix_now().unwrap_or(0),
        ))
    })
    .await
    .map_err(|_| {
        support_ticket::SupportError::Unavailable
            .public_message()
            .to_string()
    })?
}

/// My reports in Help & feedback: the reports sent from this Mac, newest first, with each status
/// checked when the service can be reached. A fixed report is dropped 10 days after the fix is found.
#[tauri::command]
async fn support_ticket_list(
    app: tauri::AppHandle,
) -> Result<Vec<support_ticket::ReportSummary>, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "OfficeKit could not find its data folder".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut api = support_ticket::HttpSupportApi::new().ok();
        support_ticket::list_reports(api.as_mut(), &data_dir, unix_now().unwrap_or(0))
    })
    .await
    .map_err(|_| {
        support_ticket::SupportError::Unavailable
            .public_message()
            .to_string()
    })
}

struct DictationRuntime(Mutex<DictationRuntimeState>);

impl DictationRuntimeState {
    #[cfg(target_os = "macos")]
    fn set_capture_active(&mut self, active: bool) {
        if self.capture_active != active {
            self.capture_active = active;
            self.capture_mode_epoch = self.capture_mode_epoch.wrapping_add(1);
        }
    }

    fn clear_focus_context(&self) {
        if let Ok(mut stored) = self.focus_context.lock() {
            *stored = None;
        }
    }

    fn focus_app_name(&self) -> Option<String> {
        self.focus_context
            .lock()
            .ok()
            .and_then(|stored| stored.as_ref().and_then(|context| context.app_name.clone()))
    }

    /// Context is consumed by exactly one cleanup.
    fn take_focus_context(&self) -> Option<dictation_quality::FocusContext> {
        self.focus_context
            .lock()
            .ok()
            .and_then(|mut stored| stored.take())
    }

    /// Drops everything captured for the dictation that just ended.
    fn clear_session_text(&self) {
        self.clear_focus_context();
        if let Ok(mut commit) = self.commit_state.lock() {
            *commit = dictation_quality::CommitState::default();
        }
    }
}

struct DictationRuntimeState {
    model: DictationModel,
    model_state: ModelState,
    model_progress: Option<DictationModelProgress>,
    translate_to_english: bool,
    spoken_language: Option<String>,
    vocabulary_terms: Vec<String>,
    context_options: dictation_quality::ContextOptions,
    /// Leaf lock, filled by a short-lived reader thread so the Accessibility read
    /// (which hops to the main queue) never runs under the runtime lock.
    focus_context: Arc<Mutex<Option<dictation_quality::FocusContext>>>,
    streaming_commit: bool,
    /// Where each dictation's raw audio is kept for troubleshooting; `None` is the default (off).
    raw_audio_directory: Option<std::path::PathBuf>,
    llm_polish: bool,
    /// Numbers about the last capture that failed after audio was collected; taken once
    /// when the failure is reported, so the history can say what the microphone heard.
    last_failure_capture: Option<dictation_quality::CaptureStats>,
    /// Leaf lock: never held while taking another lock, so the stop path and the
    /// background commit cannot deadlock.
    commit_state: Arc<Mutex<dictation_quality::CommitState>>,
    #[cfg(target_os = "macos")]
    capture_active: bool,
    #[cfg(target_os = "macos")]
    capture_mode_epoch: u64,
    #[cfg(target_os = "macos")]
    tray_capture_generation: Option<u64>,
    #[cfg(target_os = "macos")]
    hotkey_state: HotkeyState,
    hotkey_key: DictationHotkeyKey,
    custom_hotkey: Option<DictationCustomHotkey>,
    #[cfg(target_os = "macos")]
    engine: Option<Arc<Mutex<speech_model::SpeechModel<DictationEngine>>>>,
    #[cfg(target_os = "macos")]
    meeting_recording: bool,
    #[cfg(target_os = "macos")]
    /// Ends the recorder and hands it the last samples.
    meeting_stop_tx: Option<std::sync::mpsc::Sender<meeting_spool::Audio>>,
}

#[derive(Clone, serde::Serialize)]
struct DictationMeetingStatus {
    is_recording: bool,
    source: String,
    duration_seconds: f64,
}

#[derive(Clone, serde::Serialize)]
struct DictationMeetingProgress {
    duration_seconds: f64,
}

#[derive(Clone, serde::Serialize)]
struct DictationScreenRecordingStatus {
    permission: &'static str,
    message: &'static str,
}

#[derive(serde::Serialize)]
struct DictationModelStatus {
    model_id: &'static str,
    model: &'static str,
    language_support: &'static str,
    state: ModelState,
    message: String,
    progress: Option<DictationModelProgress>,
}

#[derive(Clone, serde::Serialize)]
struct DictationModelProgress {
    phase: &'static str,
    fraction: Option<f64>,
    bytes_downloaded: Option<u64>,
    bytes_total: Option<u64>,
    completed_files: Option<u32>,
    total_files: Option<u32>,
}

#[derive(serde::Serialize)]
struct DictationModelInventoryEntry {
    /// A `DictationModel` id, a TinyASR pack's id, or `dictation::PARAKEET_VOCABULARY_ID` for
    /// the dictionary model.
    model_id: &'static str,
    model: &'static str,
    state: ModelState,
    size_bytes: u64,
    /// False for a support model (Parakeet's dictionary model) that goes with its speech model.
    removable: bool,
    /// Bytes a delete of this row also frees: the dictionary model, on the last Parakeet row.
    also_removes_bytes: u64,
}

#[derive(serde::Serialize)]
struct DictationMicrophoneStatus {
    permission: MicrophonePermission,
    message: &'static str,
    input_available: bool,
}

#[derive(serde::Serialize)]
struct DictationAccessibilityStatus {
    permission: AccessibilityPermission,
    message: &'static str,
    /// What to press in System Settings on this version of macOS; empty when nothing is left to do.
    steps: &'static str,
}

#[derive(serde::Serialize)]
struct DictationCaptureStatus {
    state: &'static str,
}

#[derive(Clone, Debug, serde::Serialize)]
struct DictationTranscript {
    text: String,
    translated_text: Option<String>,
    audio_duration_seconds: f64,
    capture_generation: Option<u64>,
    delivery_status: Option<&'static str>,
    /// Numbers about the recording for the history steps view; set once at capture.
    #[serde(skip_serializing_if = "Option::is_none")]
    capture: Option<dictation_quality::CaptureStats>,
    /// Descriptive pitch metrics from bounded microphone windows when Speech Coach is on.
    #[serde(skip_serializing_if = "Option::is_none")]
    speech_coach_metrics: Option<DictationSpeechCoachMetrics>,
    /// What each cleanup stage did; set when the transcript is cleaned and pasted.
    #[serde(skip_serializing_if = "Option::is_none")]
    steps: Option<DictationSteps>,
    /// Display name of the speech model that produced the text.
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<&'static str>,
    /// When the opt-in raw audio copy of this dictation is deleted (unix seconds).
    #[serde(skip_serializing_if = "Option::is_none")]
    raw_audio_expires_at: Option<u64>,
    /// Segments decoded while speaking ("Faster results"); only set when there were several.
    #[serde(skip_serializing_if = "Option::is_none")]
    pieces: Option<Vec<String>>,
    /// The app the text was pasted into; only set when "Use the app you are typing in" is on.
    #[serde(skip_serializing_if = "Option::is_none")]
    app: Option<DictationFocusedApp>,
}

#[derive(Clone, Debug, serde::Serialize)]
struct DictationFocusedApp {
    name: String,
    bundle_id: String,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "snake_case")]
struct DictationSpeechCoachMetrics {
    pitch_median_hz: u16,
    pitch_range_hz: u16,
}

/// What the dictation overlay says when the shortcut could not start recording. It has room for
/// two short lines, so the long Sound-settings advice is trimmed; other messages are already short.
fn overlay_failure_text(error: &str) -> String {
    if error.starts_with("No microphone is connected") {
        "No microphone detected · connect one or choose an input in Sound settings".to_string()
    } else {
        error.chars().take(100).collect()
    }
}

/// Longest input-device name the overlay shows before cutting it with an ellipsis. Measured against the
/// two-line 328 pt label (2026-12-08): longer realistic names wrap to a third line and are clipped.
const OVERLAY_INPUT_NAME_MAX_CHARS: usize = 22;
const OVERLAY_INPUT_HINT: &str = "check System Settings › Sound › Input";
const NO_AUDIO_CAPTURED_MESSAGE: &str = "No audio was captured; please try again";
const NO_SPEECH_MESSAGE: &str =
    "No speech was recognized. Check the microphone and try speaking again.";

/// The input device as the overlay names it: quoted and cut to fit, or "the microphone".
fn overlay_input_label(input_name: Option<&str>) -> String {
    let clean: String = input_name
        .unwrap_or_default()
        .chars()
        .filter(|character| !character.is_control())
        .collect();
    let clean = clean.trim();
    if clean.is_empty() {
        return "the microphone".to_string();
    }
    let mut characters = clean.chars();
    let label: String = characters
        .by_ref()
        .take(OVERLAY_INPUT_NAME_MAX_CHARS)
        .collect();
    if characters.next().is_some() {
        format!("“{}…”", label.trim_end())
    } else {
        format!("“{label}”")
    }
}

/// What the overlay says when a held-key dictation ends without text (approved mock 2026-12-08).
/// No audio at all and pure digital silence name the input device, since a switched or dead input
/// is the usual cause; other failures keep their own short message. None: nothing to say.
fn overlay_stop_failure_text(
    error: &str,
    silent_capture: bool,
    input_name: Option<&str>,
) -> Option<String> {
    if error.starts_with("Dictation is not recording") {
        return None;
    }
    let input = overlay_input_label(input_name);
    if error == NO_AUDIO_CAPTURED_MESSAGE
        || error
            == crate::dictation::audio_input_error_message(crate::dictation::AudioInputError::Empty)
    {
        return Some(overlay_no_sound_text(&input));
    }
    if error.starts_with(NO_SPEECH_MESSAGE) {
        // The history keeps the capture numbers; on the overlay they would be cut off mid-sentence.
        return Some(if silent_capture {
            overlay_only_silence_text(&input)
        } else {
            NO_SPEECH_MESSAGE.to_string()
        });
    }
    Some(overlay_failure_text(error))
}

/// Overlay text for an input that delivered no audio at all (approved mocks 2026-12-08 and 2026-12-10).
fn overlay_no_sound_text(input: &str) -> String {
    format!("No sound from {input} · {OVERLAY_INPUT_HINT}")
}

/// Overlay text for an input that delivered only digital silence (approved mocks 2026-12-08 and 2026-12-10).
fn overlay_only_silence_text(input: &str) -> String {
    format!("Only silence from {input} · {OVERLAY_INPUT_HINT}")
}

/// What the overlay says when the microphone gave no real sound while the key is still held,
/// so the person learns it before speaking, not after.
fn mic_start_failure_text(
    failure: crate::dictation::MicStartFailure,
    input_name: Option<&str>,
) -> String {
    let input = overlay_input_label(input_name);
    match failure {
        crate::dictation::MicStartFailure::NoSound => overlay_no_sound_text(&input),
        crate::dictation::MicStartFailure::OnlySilence => overlay_only_silence_text(&input),
    }
}

/// Who started a capture, so a check only ever ends its own.
#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CaptureOwner {
    /// The held dictation key; it must still be recording.
    HeldKey,
    /// Menu-bar quick dictation with this overlay generation.
    Tray(u64),
}

/// What the history records for an early failure; both are filed as capture errors.
const MIC_ONLY_SILENCE_MESSAGE: &str =
    "Audio capture heard only silence from the microphone; check the input device";

/// Runs once, `MIC_START_TIMEOUT` after a capture started, under the runtime lock. When the
/// microphone never delivered real sound, ends the owner's capture state (the caller then
/// discards the native capture and reports with `report_silent_microphone` after the lock) and
/// returns the failure and its history payload. Leaves everything alone otherwise.
#[cfg(target_os = "macos")]
fn abandon_silent_capture(
    current: &mut DictationRuntimeState,
    signal: MicSignal,
    owner: CaptureOwner,
) -> Option<(MicStartFailure, serde_json::Value)> {
    let owned = match owner {
        CaptureOwner::HeldKey => current.hotkey_state == HotkeyState::Recording,
        CaptureOwner::Tray(generation) => current.tray_capture_generation == Some(generation),
    };
    if !owned || !current.capture_active {
        return None;
    }
    let failure = mic_start_failure(signal)?;
    match owner {
        // Releasing the key later has nothing to transcribe.
        CaptureOwner::HeldKey => {
            current.hotkey_state =
                transition_hotkey(HotkeyState::Recording, HotkeyEvent::CaptureFailed).state;
        }
        CaptureOwner::Tray(_) => current.tray_capture_generation = None,
    }
    current.set_capture_active(false);
    current.clear_session_text();
    current.last_failure_capture = None;
    let message = match failure {
        MicStartFailure::NoSound => NO_AUDIO_CAPTURED_MESSAGE,
        MicStartFailure::OnlySilence => MIC_ONLY_SILENCE_MESSAGE,
    };
    Some((failure, attempt_failure_payload(current, message)))
}

/// The timeout check for one capture: reads the native signal and, when it was silent, ends the
/// capture at once (no first-buffer grace). Called under the runtime lock.
#[cfg(target_os = "macos")]
fn end_capture_if_microphone_silent(
    current: &mut DictationRuntimeState,
    generation: u64,
    owner: CaptureOwner,
) -> Option<(MicStartFailure, serde_json::Value)> {
    if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
        return None;
    }
    let signal = mic_signal_from_code(unsafe { officekit_dictation_capture_signal_state() });
    let abandoned = abandon_silent_capture(current, signal, owner)?;
    unsafe { officekit_dictation_discard_silent_capture() };
    Some(abandoned)
}

#[cfg(target_os = "macos")]
fn hotkey_status(current: &DictationRuntimeState) -> DictationHotkeyStatus {
    DictationHotkeyStatus {
        state: current.hotkey_state,
        key: current.hotkey_key,
        custom_binding: current.custom_hotkey.clone(),
    }
}

#[cfg(target_os = "macos")]
fn report_silent_microphone(
    app: &tauri::AppHandle,
    generation: u64,
    failure: MicStartFailure,
    history: serde_json::Value,
) {
    let text = mic_start_failure_text(failure, default_input_name().as_deref());
    unsafe { officekit_dictation_overlay_fail(text.as_ptr(), text.len() as u64, generation) };
    let _ = app.emit("dictation-attempt-failed", history);
    let _ = app.emit("dictation-error", NO_AUDIO_CAPTURED_MESSAGE);
}

#[cfg(target_os = "macos")]
fn default_input_name() -> Option<String> {
    let mut buffer = [0_u8; 256];
    let written =
        unsafe { officekit_dictation_default_input_name(buffer.as_mut_ptr(), buffer.len() as i32) };
    let written = usize::try_from(written).ok()?.min(buffer.len());
    Some(String::from_utf8_lossy(&buffer[..written]).into_owned())
}

/// Why a dictation attempt produced no text, for the history. Message wording decides the
/// kind because the capture and decode errors are plain strings.
fn attempt_failure_kind(message: &str) -> &'static str {
    if message.starts_with("No speech was recognized") {
        "no-speech"
    } else if message.starts_with("Audio capture")
        || message.starts_with("No audio was captured")
        || message.starts_with("No audio reached OfficeKit")
        || message.starts_with("Dictation exceeded")
        || message.starts_with("Dictation is not recording")
    {
        "capture-error"
    } else {
        "model-error"
    }
}

/// Event payload for a failed attempt. Takes the stored capture numbers so they are reported
/// once. Numbers and the message only, never audio or text.
#[cfg(target_os = "macos")]
fn attempt_failure_payload(
    current: &mut DictationRuntimeState,
    message: &str,
) -> serde_json::Value {
    serde_json::json!({
        "kind": attempt_failure_kind(message),
        "message": message,
        "capture": current.last_failure_capture.take(),
        "model": current.model.display_name(),
    })
}

/// What a failed stop tells the person (overlay text, if any) and the history (event payload).
/// The silence check reads the capture numbers before the payload takes them.
#[cfg(target_os = "macos")]
fn stop_failure_report(
    current: &mut DictationRuntimeState,
    error: &str,
    input_name: Option<&str>,
) -> (Option<String>, serde_json::Value) {
    let silent_capture = current
        .last_failure_capture
        .as_ref()
        .is_some_and(|capture| capture.level_db.is_none());
    (
        overlay_stop_failure_text(error, silent_capture, input_name),
        attempt_failure_payload(current, error),
    )
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
struct DictionaryChange {
    from: String,
    to: String,
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
struct DictationSteps {
    /// Text after smart cleanup removals; absent when smart cleanup was off.
    after_smart: Option<String>,
    dictionary_changes: Vec<DictionaryChange>,
    /// Text after dictionary, punctuation and capitalisation, before any polish.
    rules_text: String,
    /// Text after Harper's clear grammar fixes; absent when Fix grammar was off.
    grammar_text: Option<String>,
    grammar_fixes: Vec<coach_grammar::AppliedFix>,
    polished: bool,
}

#[derive(Clone, Debug, Default)]
struct CleanupOutcome {
    text: String,
    after_smart: Option<String>,
    dictionary_changes: Vec<DictionaryChange>,
}

/// A "no speech" error says how much was recorded and how loud, so a quiet microphone is
/// visible without opening any debug tool. Numbers only.
fn with_capture_numbers(message: String, capture: &dictation_quality::CaptureStats) -> String {
    if !message.starts_with("No speech was recognized") {
        return message;
    }
    let level = capture
        .level_db
        .map_or_else(|| "silent".to_string(), |db| format!("{db} dB"));
    format!(
        "{message} Recorded {:.1} s, speech found {:.1} s, loudest level {level}.",
        capture.recorded_seconds, capture.speech_seconds
    )
}

fn captured_transcript(text: String, sample_count: u64) -> Result<DictationTranscript, String> {
    if !(crate::dictation::MIN_DICTATION_SAMPLES..=crate::dictation::MAX_DICTATION_SAMPLES)
        .contains(&sample_count)
    {
        return Err(
            "Captured audio duration is outside the supported limits. Try recording again.".into(),
        );
    }
    // Capture samples are authoritative for both models; inference metadata is not
    // a duration/validity authority and may be unavailable on empty-speech results.
    let duration = sample_count as f64 / crate::dictation::DICTATION_SAMPLE_RATE as f64;
    crate::dictation::validate_transcript(&text, duration).map_err(|error| {
        match error {
            crate::dictation::TranscriptValidationError::Empty => NO_SPEECH_MESSAGE,
            crate::dictation::TranscriptValidationError::TooLong => {
                "The transcript exceeds the 256 KiB text limit. Record a shorter passage."
            }
            crate::dictation::TranscriptValidationError::InvalidDuration => {
                "Captured audio duration is outside the supported limits. Try recording again."
            }
        }
        .to_string()
    })?;
    Ok(DictationTranscript {
        text,
        translated_text: None,
        audio_duration_seconds: duration,
        capture_generation: None,
        delivery_status: None,
        capture: None,
        speech_coach_metrics: None,
        steps: None,
        model: None,
        raw_audio_expires_at: None,
        pieces: None,
        app: None,
    })
}

#[cfg(target_os = "macos")]
#[derive(Clone, serde::Serialize)]
struct DictationPreview {
    text: String,
}

#[cfg(target_os = "macos")]
static SCREENSHOT_APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

#[cfg(target_os = "macos")]
extern "C" fn screenshot_shortcut_pressed() {
    if let Some(app) = SCREENSHOT_APP.get() {
        let _ = app.emit("screenshot-requested", ());
    }
}

#[tauri::command]
fn screenshot_shortcut_configure(choice: i32, app: tauri::AppHandle) -> Result<(), String> {
    if !(0..=2).contains(&choice) {
        return Err("Choose a supported screenshot shortcut".into());
    }
    #[cfg(target_os = "macos")]
    {
        let _ = SCREENSHOT_APP.set(app);
        match unsafe {
            officekit_screenshot_shortcut_configure(choice, screenshot_shortcut_pressed)
        } {
            0 => Ok(()),
            1 => Err("Allow App control to use the screenshot shortcut".into()),
            _ => Err("The screenshot shortcut could not be enabled".into()),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Screenshot capture shortcuts are available on macOS".into())
    }
}

/// Runs the interactive macOS area capture into `path`. `Ok(false)` means the user cancelled.
#[cfg(target_os = "macos")]
fn run_screencapture(path: &std::path::Path) -> Result<bool, String> {
    let status = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-i", "-s", "-x", "-t", "png"])
        .arg(path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|_| "Screenshot capture could not start".to_string())?;
    if path.exists() {
        return Ok(true);
    }
    if !status.success() && unsafe { officekit_dictation_screen_recording_permission_status() } != 0
    {
        return Err(
            "Allow Screen Recording access for OfficeKit before capturing a screenshot".into(),
        );
    }
    Ok(false)
}

#[tauri::command]
async fn screenshot_capture(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::Engine;
        static CAPTURING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if CAPTURING.swap(true, std::sync::atomic::Ordering::SeqCst) {
            return Err("Screenshot capture is already open".into());
        }
        // With the capture bar on for this shortcut, the capture is saved into the screenshot
        // folder and shown in the bar; the main window stays where it is.
        let bar = capture_bar::runtime().filter(|runtime| runtime.owns_shortcut());
        let result = tauri::async_runtime::spawn_blocking(move || {
            if let Some(runtime) = bar {
                // The capture stays in the screenshot folder; the bar owns it from here.
                let path = runtime.shortcut_target();
                if run_screencapture(&path)? {
                    runtime.capture(capture_bar::Source::Shortcut, path);
                }
                return Ok(None);
            }
            let path =
                std::env::temp_dir().join(format!("officekit-capture-{}.png", Uuid::new_v4()));
            let result: Result<Option<String>, String> = (|| {
                if !run_screencapture(&path)? {
                    return Ok(None);
                }
                let file = std::fs::File::open(&path)
                    .map_err(|_| "Screenshot could not be read".to_string())?;
                let mut bytes = Vec::new();
                file.take(64 * 1024 * 1024 + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| "Screenshot could not be read".to_string())?;
                if bytes.is_empty() || bytes.len() > 64 * 1024 * 1024 {
                    return Err("Screenshot exceeds the 64 MiB limit".into());
                }
                Ok(Some(
                    base64::engine::general_purpose::STANDARD.encode(bytes),
                ))
            })();
            let _ = std::fs::remove_file(path);
            result
        })
        .await
        .map_err(|_| "Screenshot capture is unavailable".to_string());
        CAPTURING.store(false, std::sync::atomic::Ordering::SeqCst);
        let result = result??;
        if result.is_some() {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        Ok(result)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Screenshot capture is available on macOS".into())
    }
}

#[derive(Clone, serde::Serialize)]
struct DictationHotkeyStatus {
    state: HotkeyState,
    key: DictationHotkeyKey,
    custom_binding: Option<DictationCustomHotkey>,
}

fn dictation_microphone_status_for(
    permission: MicrophonePermission,
    input_available: bool,
) -> DictationMicrophoneStatus {
    let message = if permission == MicrophonePermission::Granted && !input_available {
        "No microphone detected. Connect one or choose an input in macOS Sound settings."
    } else {
        match permission {
            MicrophonePermission::Granted => "Microphone access is enabled.",
            MicrophonePermission::Undetermined => "Allow microphone access to dictate.",
            MicrophonePermission::Denied => "Allow microphone access in System Settings.",
            MicrophonePermission::Unavailable => "Microphone access is unavailable on this Mac.",
        }
    };
    DictationMicrophoneStatus {
        permission,
        message,
        input_available,
    }
}

fn dictation_accessibility_status_for(
    permission: AccessibilityPermission,
    macos: i32,
) -> DictationAccessibilityStatus {
    let message = match permission {
        AccessibilityPermission::Granted => "App control is allowed.",
        AccessibilityPermission::Denied => "Allow App control to use the dictation shortcut.",
        AccessibilityPermission::ChosenApps => "App control is allowed for only some apps.",
        AccessibilityPermission::Unavailable => "App control is unavailable on this Mac.",
    };
    DictationAccessibilityStatus {
        permission,
        message,
        steps: app_control_steps(permission, macos),
    }
}

/// System Settings renamed this permission twice in macOS 27; `macos` is the version as major × 100 + minor.
fn app_control_steps(permission: AccessibilityPermission, macos: i32) -> &'static str {
    match permission {
        AccessibilityPermission::Granted | AccessibilityPermission::Unavailable => "",
        AccessibilityPermission::ChosenApps => {
            "Only the apps you chose are allowed. In System & App Protection Override, open OfficeKit and choose Override System Protections."
        }
        AccessibilityPermission::Denied if macos >= 2703 => {
            "In System & App Protection Override, press +, pick OfficeKit, then choose Override System Protections and press OK on each line. Already in the list? Remove it with − first: that entry belongs to an earlier copy."
        }
        AccessibilityPermission::Denied if macos >= 2700 => {
            "In Device Control and Data Access, switch OfficeKit on. Already on? Remove it with − and add it again."
        }
        AccessibilityPermission::Denied => "In Accessibility, switch OfficeKit on. Already on? Remove it with − and add it again.",
    }
}

#[cfg(target_os = "macos")]
fn macos_version_code() -> i32 {
    unsafe { officekit_macos_version() }
}

fn dictation_permission_settings_url(kind: &str) -> Option<&'static str> {
    match kind {
        "microphone" => {
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
        }
        "accessibility" => {
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
        }
        "screen" | "screen-recording" => {
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
        }
        "calendar" => {
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")
        }
        "storage" | "all-files" | "files" => {
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
        }
        "removable" => {
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_RemovableVolume")
        }
        "keyboard" => Some("x-apple.systempreferences:com.apple.Keyboard-Settings.extension"),
        _ => None,
    }
}

/// Opens one of the allowlisted System Settings panes by its kind.
fn open_settings_pane(kind: &str) -> Result<(), String> {
    let url = dictation_permission_settings_url(kind)
        .ok_or_else(|| "Unsupported permission settings page".to_string())?;
    std::process::Command::new("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open System Settings: {error}"))
}

/// Shows the main window, unminimised and focused.
pub(crate) fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_open_permission_settings(kind: String) -> Result<(), String> {
    open_settings_pane(&kind)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_open_permission_settings(_kind: String) -> Result<(), String> {
    Err("System Settings permission links are available on macOS only".to_string())
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_microphone_permission() -> DictationMicrophoneStatus {
    let code = unsafe { officekit_dictation_microphone_permission_status() };
    let input_available = unsafe { officekit_dictation_has_audio_input() != 0 };
    dictation_microphone_status_for(microphone_permission_from_code(code), input_available)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_microphone_permission() -> DictationMicrophoneStatus {
    dictation_microphone_status_for(MicrophonePermission::Unavailable, false)
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_request_microphone_permission() -> DictationMicrophoneStatus {
    let code = unsafe { officekit_dictation_request_microphone_permission() };
    let input_available = unsafe { officekit_dictation_has_audio_input() != 0 };
    dictation_microphone_status_for(microphone_permission_from_code(code), input_available)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_request_microphone_permission() -> DictationMicrophoneStatus {
    dictation_microphone_status_for(MicrophonePermission::Unavailable, false)
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_accessibility_permission() -> DictationAccessibilityStatus {
    let code = unsafe { officekit_dictation_accessibility_status() };
    dictation_accessibility_status_for(
        accessibility_permission_from_code(code),
        macos_version_code(),
    )
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_accessibility_permission() -> DictationAccessibilityStatus {
    dictation_accessibility_status_for(AccessibilityPermission::Unavailable, 0)
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_request_accessibility_permission() -> DictationAccessibilityStatus {
    let code = unsafe { officekit_dictation_request_accessibility_permission() };
    dictation_accessibility_status_for(
        accessibility_permission_from_code(code),
        macos_version_code(),
    )
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_request_accessibility_permission() -> DictationAccessibilityStatus {
    dictation_accessibility_status_for(AccessibilityPermission::Unavailable, 0)
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_capture_start(
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationCaptureStatus, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation capture is unavailable".to_string())?;
    if current.hotkey_state != HotkeyState::Disabled {
        return Err("Disable the push-to-talk shortcut before starting an in-app recording".into());
    }
    start_capture_locked(&mut current)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_capture_start() -> Result<DictationCaptureStatus, String> {
    Err("Local dictation capture is unavailable on this platform".into())
}

#[cfg(target_os = "macos")]
struct ClearNativeDictationSamples;

#[cfg(target_os = "macos")]
impl Drop for ClearNativeDictationSamples {
    fn drop(&mut self) {
        unsafe { officekit_dictation_clear_samples() };
    }
}

#[cfg(target_os = "macos")]
fn speech_model_available(current: &DictationRuntimeState) -> bool {
    matches!(
        current.model_state,
        ModelState::Installed | ModelState::Ready
    ) && current.engine.is_some()
}

#[cfg(target_os = "macos")]
fn mark_speech_model_failed(
    current: &mut DictationRuntimeState,
    failed: &Arc<Mutex<speech_model::SpeechModel<DictationEngine>>>,
) -> Option<bool> {
    if !speech_model_available(current)
        || !current
            .engine
            .as_ref()
            .is_some_and(|engine| Arc::ptr_eq(engine, failed))
    {
        return None;
    }
    current.model_state = ModelState::Failed;
    let meeting = current.meeting_recording;
    if meeting {
        current.meeting_recording = false;
        current.set_capture_active(false);
        current.meeting_stop_tx = None;
    }
    Some(meeting)
}

#[cfg(target_os = "macos")]
fn report_speech_model_failure(
    app: &tauri::AppHandle,
    failed: &Arc<Mutex<speech_model::SpeechModel<DictationEngine>>>,
    message: &str,
    duration_seconds: f64,
) {
    let runtime = app.state::<DictationRuntime>();
    let meeting = {
        let Ok(mut current) = runtime.0.lock() else {
            return;
        };
        let Some(meeting) = mark_speech_model_failed(&mut current, failed) else {
            return;
        };
        if meeting {
            unsafe {
                officekit_dictation_stop_capture();
                officekit_dictation_clear_samples();
            }
        }
        meeting
    };
    // Release DictationRuntime before taking CoachRuntime or notifying the UI.
    if let Some(coach) = app.try_state::<speech_coach::CoachRuntime>() {
        speech_coach::stop_for_model_failure(&coach);
    }
    if meeting {
        let _ = app.emit(
            "dictation-meeting-stopped",
            DictationMeetingProgress { duration_seconds },
        );
    }
    let _ = app.emit(
        "dictation-error",
        serde_json::json!({"speech_model":true,"meeting":meeting,"message":message}),
    );
}

#[cfg(target_os = "macos")]
fn register_deferred_speech_model(current: &mut DictationRuntimeState) -> Result<(), String> {
    if current.model_state != ModelState::Installed || current.engine.is_some() {
        return Ok(());
    }
    let model = current.model;
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "The local model folder is unavailable".to_string())?;
    let path = model
        .files_directory(&home, current.spoken_language.as_deref())
        .ok_or_else(|| CHOOSE_LANGUAGE.to_string())?;
    register_deferred_speech_model_from_cache(current, path)
}

#[cfg(target_os = "macos")]
fn register_deferred_speech_model_from_cache(
    current: &mut DictationRuntimeState,
    path: std::path::PathBuf,
) -> Result<(), String> {
    let model = current.model;
    if !model_files_present_for(&path, model) {
        current.model_state = ModelState::NotInstalled;
        return Err("Prepare the selected local speech model before recording".into());
    }
    // Captures only the model ID/path, never AppHandle (which would retain its own runtime).
    current.engine = Some(Arc::new(Mutex::new(speech_model::SpeechModel::deferred(
        move || load_cached_speech_model(model, &path),
    ))));
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn register_speech_model(app: &tauri::AppHandle) -> Result<(), String> {
    let runtime = app.state::<DictationRuntime>();
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation model is unavailable".to_string())?;
    register_deferred_speech_model(&mut current)
}

#[cfg(target_os = "macos")]
fn load_cached_speech_model(
    model: DictationModel,
    path: &std::path::Path,
) -> Result<DictationEngine, String> {
    if !model_files_present_for(path, model) {
        return Err(
            "The cached speech model is incomplete. Prepare it again before recording".into(),
        );
    }
    if let Some(filename) = model.whisper_filename() {
        let home = std::env::var_os("HOME")
            .map(std::path::PathBuf::from)
            .ok_or_else(|| "The local model folder is unavailable".to_string())?;
        let model_path = verified_cached_whisper_file(
            &home.join("Library/Application Support/OfficeKit/Models"),
            path,
            filename,
            model
                .whisper_file_size()
                .ok_or_else(|| "The selected model has no expected size".to_string())?,
            model
                .whisper_sha256()
                .ok_or_else(|| "The selected model has no integrity checksum".to_string())?,
        )?;
        return WhisperContext::new_with_params(
            model_path.to_string_lossy().as_ref(),
            WhisperContextParameters::default(),
        )
        .map(DictationEngine::Whisper)
        .map_err(|_| "Could not load this Whisper model on this Mac".to_string());
    }
    if model == DictationModel::TinyAsr {
        return tiny_asr::Engine::open(path).map(DictationEngine::Tiny);
    }
    let engine = FluidAudio::new().map_err(|_| "Could not initialize local speech".to_string())?;
    match model {
        DictationModel::ParakeetV2 => engine.init_asr_version_cached(2, path),
        DictationModel::ParakeetV3 => engine.init_asr_version_cached(3, path),
        DictationModel::ParakeetUnifiedEn => engine.init_unified_asr_cached(path),
        DictationModel::Qwen3Asr => engine.init_qwen3_asr_cached(path),
        DictationModel::SenseVoiceSmall => engine.init_sensevoice_cached(path),
        DictationModel::Nemotron35Asr => engine.init_nemotron_cached(path),
        _ => return Err("The selected speech engine is unavailable".into()),
    }
    .map_err(|_| "Could not load the cached local speech model. Prepare it again".to_string())?;
    Ok(DictationEngine::Fluid(engine))
}

#[cfg(target_os = "macos")]
fn verified_cached_whisper_file(
    root: &std::path::Path,
    directory: &std::path::Path,
    filename: &str,
    expected_bytes: u64,
    expected_sha256: &str,
) -> Result<std::path::PathBuf, String> {
    if !path_is_safe_model_child(root, directory) {
        return Err("The local model folder is not safe to use".into());
    }
    let path = directory.join(filename);
    let metadata = std::fs::symlink_metadata(&path)
        .map_err(|_| "Could not verify the local model file".to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() || metadata.len() != expected_bytes
    {
        return Err("The cached Whisper model is incomplete or unsafe".into());
    }
    if sha256_file(&path).as_deref() != Ok(expected_sha256) {
        return Err(
            "The cached Whisper model failed integrity verification. Prepare it again".into(),
        );
    }
    Ok(path)
}

#[cfg(target_os = "macos")]
fn start_capture_locked(
    current: &mut DictationRuntimeState,
) -> Result<DictationCaptureStatus, String> {
    register_deferred_speech_model(current)?;
    let permission = microphone_permission_from_code(unsafe {
        officekit_dictation_microphone_permission_status()
    });
    if let Err(error) = capture_start_allowed(
        current.model_state,
        current.engine.is_some(),
        permission,
        current.capture_active,
    ) {
        return Err(match error {
            CaptureStartError::ModelNotReady => "Prepare the local speech model before recording",
            CaptureStartError::PermissionDenied => "Allow microphone access before recording",
            CaptureStartError::AlreadyActive => "Dictation is already recording",
            CaptureStartError::Unavailable => "The microphone is unavailable",
            CaptureStartError::NoInputDevice => "No microphone is connected. Connect a microphone and select it in macOS Sound settings.",
        }
        .into());
    }
    let code = unsafe { officekit_dictation_start_capture() };
    if let Some(error) = capture_start_error_from_code(code) {
        return Err(match error {
            CaptureStartError::ModelNotReady => "Prepare the local speech model before recording",
            CaptureStartError::AlreadyActive => "Dictation is already recording",
            CaptureStartError::PermissionDenied => "Allow microphone access before recording",
            CaptureStartError::Unavailable => "The microphone could not start recording",
            CaptureStartError::NoInputDevice => "No microphone is connected. Connect a microphone and select it in macOS Sound settings.",
        }
        .into());
    }
    current.set_capture_active(true);
    // Speech Coach coaches this dictation; it leaves again when the dictation stops.
    if speech_coach::attach_on_dictation() {
        let _ = unsafe { officekit_dictation_coach_start_for_dictation() };
    }
    let generation = unsafe { officekit_dictation_overlay_generation() };
    current.clear_focus_context();
    if let Ok(mut commit) = current.commit_state.lock() {
        commit.reset(generation);
    }
    // Field text is only useful to the optional on-device rewrite, so it is not read
    // unless that is on as well.
    let options = dictation_quality::ContextOptions {
        field_text: current.context_options.field_text && current.llm_polish,
        ..current.context_options
    };
    if options.wants_context() {
        let slot = Arc::clone(&current.focus_context);
        thread::spawn(move || {
            let context = read_focus_context(options);
            // A newer capture may have started or this one been cancelled meanwhile.
            if unsafe { officekit_dictation_overlay_generation() } == generation {
                if let Ok(mut stored) = slot.lock() {
                    *stored = context;
                }
            }
        });
    }
    Ok(DictationCaptureStatus { state: "recording" })
}

/// While the user is still speaking, decode any finished phrase that ends in a
/// pause so key release only has the last phrase left to decode. Every failure
/// leaves the audio uncommitted, and the final pass decodes it as before.
#[cfg(target_os = "macos")]
fn commit_ready_segment(app: &tauri::AppHandle, generation: u64) {
    let Some(runtime) = app.try_state::<DictationRuntime>() else {
        return;
    };
    let (model, language, hints, engine, commit_state) = {
        let Ok(current) = runtime.0.lock() else {
            return;
        };
        if !current.capture_active || !current.streaming_commit || current.translate_to_english {
            return;
        }
        let Some(engine) = current.engine.clone() else {
            return;
        };
        (
            current.model,
            current.spoken_language.clone(),
            dictation_quality::decode_hints(
                &current.vocabulary_terms,
                current.focus_app_name().as_deref(),
            ),
            engine,
            Arc::clone(&current.commit_state),
        )
    };
    let (committed_end, next_try_at) = {
        let Ok(state) = commit_state.lock() else {
            return;
        };
        if state.generation() != generation {
            return;
        }
        (state.committed_end(), state.next_try_at())
    };
    let available = unsafe { officekit_dictation_sample_count() } as usize;
    if available < (committed_end + dictation_quality::COMMIT_MIN_PENDING_SAMPLES).max(next_try_at)
    {
        return;
    }
    let mut pending = vec![0.0_f32; available - committed_end];
    let copied = unsafe {
        officekit_dictation_copy_samples_range(
            pending.as_mut_ptr(),
            committed_end as u64,
            pending.len() as u64,
        )
    };
    if copied != pending.len() as u64 {
        pending.fill(0.0);
        return;
    }
    let Some(cut) = dictation_quality::find_commit_boundary(&pending) else {
        pending.fill(0.0);
        return;
    };
    let result = engine.lock().ok().map(|mut engine| {
        transcribe_samples_buffer(
            &mut engine,
            model,
            &pending[..cut],
            false,
            language.as_deref(),
            &hints,
        )
    });
    // A decode with far fewer words than the speech holds lost some. Leave the audio
    // uncommitted so the release decode (or a later segment) covers it, never drop it.
    let trusted = matches!(&result, Some(Ok(text))
        if dictation_quality::decode_is_plausible(&pending[..cut], text));
    if let (true, Some(Ok(text))) = (trusted, &result) {
        if let Ok(mut state) = commit_state.lock() {
            state.commit(generation, committed_end, committed_end + cut, text);
        }
    } else if let Ok(mut state) = commit_state.lock() {
        state.reject(generation, available);
    }
    pending.fill(0.0);
}

/// Best-effort read of the focused app and field. Any failure means no context.
#[cfg(target_os = "macos")]
fn read_focus_context(
    options: dictation_quality::ContextOptions,
) -> Option<dictation_quality::FocusContext> {
    if !options.wants_context() {
        return None;
    }
    let mut buffer = vec![0_u8; dictation_quality::FOCUS_CONTEXT_BUFFER_BYTES];
    let written = unsafe {
        officekit_dictation_focus_context(
            i32::from(options.field_text),
            buffer.as_mut_ptr(),
            buffer.len() as u64,
        )
    };
    let context = usize::try_from(written)
        .ok()
        .filter(|length| *length > 0 && *length <= buffer.len())
        .and_then(|length| dictation_quality::parse_focus_context(&buffer[..length]))
        .and_then(|context| context.filtered(options));
    buffer.fill(0);
    context
}

#[cfg(target_os = "macos")]
fn stop_capture_locked(current: &mut DictationRuntimeState) -> Result<DictationTranscript, String> {
    current.last_failure_capture = None;
    if !current.capture_active {
        return Err("Dictation is not recording".into());
    }
    let stop_code = unsafe { officekit_dictation_stop_capture() };
    current.set_capture_active(false);
    let _clear_samples = ClearNativeDictationSamples;
    if let Some(error) = capture_stop_error_from_code(stop_code) {
        return Err(match error {
            CaptureStopError::NotActive => "Dictation is not recording",
            CaptureStopError::DeviceFailure => "Audio capture failed; please try again",
            CaptureStopError::TooLong => "Dictation exceeded the five-minute limit",
            CaptureStopError::NoSamples => NO_AUDIO_CAPTURED_MESSAGE,
        }
        .into());
    }

    let sample_count = unsafe { officekit_dictation_sample_count() };
    let mut samples = collect_audio_samples(sample_count, |output| unsafe {
        officekit_dictation_copy_samples(output.as_mut_ptr(), output.len() as u64)
    })
    .map_err(|error| crate::dictation::audio_input_error_message(error).to_string())?;

    let hints = dictation_quality::decode_hints(
        &current.vocabulary_terms,
        current.focus_app_name().as_deref(),
    );
    let mut decoded_pieces: Vec<String> = Vec::new();
    let (result, translated_text): (Result<String, String>, Option<String>) =
        match current.engine.as_ref() {
            Some(engine) => match engine.lock() {
                Ok(mut engine) => {
                    // Read what was committed while speaking only after taking the
                    // engine: an in-flight background decode finishes first.
                    let (committed_text, committed_samples, committed_pieces) =
                        if current.streaming_commit && !current.translate_to_english {
                            current
                                .commit_state
                                .lock()
                                .map(|state| {
                                    (
                                        state.committed_text(),
                                        state.committed_end(),
                                        state.pieces(),
                                    )
                                })
                                .unwrap_or_default()
                        } else {
                            (String::new(), 0, Vec::new())
                        };
                    let committed_samples = committed_samples.min(samples.len());
                    decoded_pieces = committed_pieces;
                    let mut source = transcribe_samples_buffer(
                        &mut engine,
                        current.model,
                        &samples[committed_samples..],
                        false,
                        current.spoken_language.as_deref(),
                        &hints,
                    )
                    .map(|tail| {
                        if !tail.trim().is_empty() {
                            decoded_pieces.push(tail.trim().to_string());
                        }
                        dictation_quality::join_committed(&committed_text, &tail)
                    });
                    let lost_words = source
                        .as_ref()
                        .is_ok_and(|text| !dictation_quality::decode_is_plausible(&samples, text));
                    if (source.is_err() || lost_words) && committed_samples > 0 {
                        decoded_pieces.clear();
                        // The shortcut failed or lost words; decode the whole recording as before.
                        source = transcribe_samples_buffer(
                            &mut engine,
                            current.model,
                            &samples,
                            false,
                            current.spoken_language.as_deref(),
                            &hints,
                        );
                    }
                    match source {
                        Ok(source) if current.translate_to_english => {
                            let translated = transcribe_samples_buffer(
                                &mut engine,
                                current.model,
                                &samples,
                                true,
                                current.spoken_language.as_deref(),
                                &hints,
                            )
                            .ok();
                            (
                                Ok(source),
                                translated.filter(|text| !text.trim().is_empty()),
                            )
                        }
                        result => (result, None),
                    }
                }
                Err(_) => (
                    Err("Local transcription is busy; please try again".to_string()),
                    None,
                ),
            },
            None => (Err("The local speech model is not ready".to_string()), None),
        };
    let capture = dictation_quality::capture_stats(&samples);
    // Opt-in troubleshooting copy. A failed write never fails the dictation.
    let raw_audio_expires_at = current
        .raw_audio_directory
        .as_deref()
        .zip(unix_now())
        .and_then(|(directory, now)| raw_audio::save(directory, &samples, now).ok());
    // The coach that joined this dictation has already left, so ask whether it was coaching.
    let speech_coach_metrics = (speech_coach::attach_on_dictation()
        || unsafe { officekit_dictation_coach_is_active() } == 1)
        .then(|| speech_coach::estimate_recording_pitch_stats(&samples, 16_000))
        .flatten()
        .map(|pitch| DictationSpeechCoachMetrics {
            pitch_median_hz: pitch.median_hz,
            pitch_range_hz: pitch.range_hz,
        });
    samples.fill(0.0);
    // The committed transcript has been joined into `result`; do not keep a copy.
    if let Ok(mut commit) = current.commit_state.lock() {
        *commit = dictation_quality::CommitState::default();
    }
    let outcome = result.and_then(|text| {
        captured_transcript(text, sample_count)
            .map_err(|message| with_capture_numbers(message, &capture))
    });
    match outcome {
        Ok(mut transcript) => {
            transcript.translated_text = translated_text;
            transcript.capture = Some(capture);
            transcript.speech_coach_metrics = speech_coach_metrics;
            transcript.model = Some(current.model.display_name());
            transcript.raw_audio_expires_at = raw_audio_expires_at;
            transcript.pieces = (decoded_pieces.len() > 1).then_some(decoded_pieces);
            Ok(transcript)
        }
        Err(message) => {
            current.last_failure_capture = Some(capture);
            Err(message)
        }
    }
}

#[cfg(target_os = "macos")]
fn decode_audio_file_to_samples(
    path: &std::path::Path,
    stopped: impl Fn() -> bool,
) -> Result<Vec<f32>, String> {
    use std::os::unix::fs::PermissionsExt;

    const MAX_INPUT_BYTES: u64 = 64 * 1024 * 1024;
    const MAX_PCM_BYTES: u64 = DICTATION_SAMPLE_RATE * 60 * 5 * 4 + 4096;
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|_| "Could not read the selected audio file".to_string())?;
    let extension = path
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    if metadata.file_type().is_symlink()
        || !metadata.is_file()
        || metadata.len() == 0
        || metadata.len() > MAX_INPUT_BYTES
        || !matches!(extension.as_str(), "wav" | "mp3" | "m4a")
    {
        return Err("Choose a non-empty WAV, MP3, or M4A audio file no larger than 64 MiB".into());
    }

    let work_dir = std::env::temp_dir().join(format!("officekit-audio-{}", Uuid::new_v4()));
    std::fs::create_dir(&work_dir)
        .map_err(|_| "Could not prepare temporary audio processing".to_string())?;
    std::fs::set_permissions(&work_dir, std::fs::Permissions::from_mode(0o700))
        .map_err(|_| "Could not secure temporary audio processing".to_string())?;
    let wav_path = work_dir.join("decoded.wav");
    let result = (|| {
        let mut child = Command::new("/usr/bin/afconvert")
            .arg(path)
            .arg(&wav_path)
            .args(["-f", "WAVE", "-d", "LEF32@16000", "-c", "1"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "macOS could not open this audio format".to_string())?;
        let started = Instant::now();
        loop {
            if let Some(status) = child
                .try_wait()
                .map_err(|_| "Audio decoding failed".to_string())?
            {
                if !status.success() {
                    return Err(
                        "This audio file could not be decoded. Try a WAV, MP3, or M4A file.".into(),
                    );
                }
                break;
            }
            if stopped() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(transcription_watch::STOPPED.into());
            }
            if started.elapsed() > Duration::from_secs(120)
                || std::fs::metadata(&wav_path)
                    .map(|entry| entry.len() > MAX_PCM_BYTES)
                    .unwrap_or(false)
            {
                let _ = child.kill();
                let _ = child.wait();
                return Err("This audio file exceeds the five-minute processing limit".into());
            }
            thread::sleep(Duration::from_millis(100));
        }
        let metadata = std::fs::metadata(&wav_path)
            .map_err(|_| "Audio decoding did not produce audio samples".to_string())?;
        if metadata.len() > MAX_PCM_BYTES {
            return Err("This audio file exceeds the five-minute processing limit".into());
        }
        let bytes =
            std::fs::read(&wav_path).map_err(|_| "Could not read the decoded audio".to_string())?;
        parse_mono_f32_wav(&bytes)
    })();
    let _ = std::fs::remove_dir_all(&work_dir);
    result
}

#[cfg(target_os = "macos")]
fn parse_mono_f32_wav(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() < 44 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("The selected audio could not be decoded to supported PCM".into());
    }
    let mut offset = 12usize;
    let mut format_ok = false;
    let mut data_range = None;
    while offset + 8 <= bytes.len() {
        let id = &bytes[offset..offset + 4];
        let size = u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().unwrap()) as usize;
        let start = offset + 8;
        let end = start
            .checked_add(size)
            .filter(|end| *end <= bytes.len())
            .ok_or_else(|| "The decoded audio file is truncated".to_string())?;
        if id == b"fmt " && size >= 16 {
            let chunk = &bytes[start..end];
            format_ok = u16::from_le_bytes(chunk[0..2].try_into().unwrap()) == 3
                && u16::from_le_bytes(chunk[2..4].try_into().unwrap()) == 1
                && u32::from_le_bytes(chunk[4..8].try_into().unwrap())
                    == DICTATION_SAMPLE_RATE as u32
                && u16::from_le_bytes(chunk[14..16].try_into().unwrap()) == 32;
        } else if id == b"data" {
            data_range = Some(start..end);
        }
        offset = end + (size & 1);
    }
    let range = data_range
        .filter(|range| {
            range.len() >= (DICTATION_SAMPLE_RATE / 10 * 4) as usize && range.len() % 4 == 0
        })
        .ok_or_else(|| "The audio file is empty or shorter than 0.1 seconds".to_string())?;
    let max_samples = (DICTATION_SAMPLE_RATE * 60 * 5) as usize;
    if !format_ok || range.len() / 4 > max_samples {
        return Err(
            "This audio file is not valid 16 kHz mono audio or exceeds five minutes".into(),
        );
    }
    let mut samples = Vec::with_capacity(range.len() / 4);
    for chunk in bytes[range].chunks_exact(4) {
        let sample = f32::from_le_bytes(chunk.try_into().unwrap());
        if !sample.is_finite() {
            samples.fill(0.0);
            return Err("The audio contains invalid sample data".into());
        }
        samples.push(sample.clamp(-1.0, 1.0));
    }
    Ok(samples)
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn dictation_transcribe_audio_file(
    app: tauri::AppHandle,
    picked: Option<workspace_native::PickedFile>,
) -> Result<DictationTranscript, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // A file already open in OfficeKit (dropped, or opened from Finder) needs no second choosing.
        if let Some(picked) = picked {
            let copy = workspace_native::SelectedFileCopy::fetch(
                app.state::<BackendApiAddress>().0,
                &app.state::<BackendApiToken>().0,
                &picked.selection_id,
                &picked.file_id,
                &picked.file_name,
            )?;
            return transcribe_audio_path(&app, copy.path());
        }
        let selected = app
            .dialog()
            .file()
            .set_title("Choose audio to transcribe")
            .add_filter("Audio", &["wav", "mp3", "m4a"])
            .blocking_pick_file();
        let Some(selected) = selected else {
            return Err("Audio selection canceled".into());
        };
        let path = selected
            .into_path()
            .map_err(|_| "Choose a local audio file".to_string())?;
        transcribe_audio_path(&app, &path)
    })
    .await
    .map_err(|_| "Audio transcription stopped unexpectedly".to_string())?
}

#[cfg(target_os = "macos")]
fn transcribe_audio_path(
    app: &tauri::AppHandle,
    path: &std::path::Path,
) -> Result<DictationTranscript, String> {
    let runtime = app.state::<DictationRuntime>();
    let (model, translate, language, hints, engine) = {
        let mut current = runtime
            .0
            .lock()
            .map_err(|_| "Dictation model is unavailable".to_string())?;
        register_deferred_speech_model(&mut current)?;
        if !speech_model_available(&current) {
            return Err("Prepare the selected local speech model before transcribing audio".into());
        }
        if current.capture_active || current.meeting_recording {
            return Err("Stop the current recording before transcribing an audio file".into());
        }
        (
            current.model,
            current.translate_to_english,
            current.spoken_language.clone(),
            dictation_quality::decode_hints(&current.vocabulary_terms, None),
            Arc::clone(current.engine.as_ref().unwrap()),
        )
    };
    // From here on the page can say how far it is, and stop it.
    let running = transcription_watch::begin(app)?;
    let watch = running.watch();
    watch.step(transcription_watch::Step::Reading);
    let mut samples = decode_audio_file_to_samples(path, || watch.stopped())?;
    let count = samples.len() as u64;
    let mut say = |engine: &mut speech_model::SpeechModel<DictationEngine>, to_english: bool| {
        transcribe_file_samples(
            engine,
            model,
            &samples,
            to_english,
            language.as_deref(),
            &hints,
            watch,
        )
    };
    let (result, translated) = match engine.lock() {
        Ok(mut engine) => match say(&mut engine, false) {
            Ok(text) if translate => {
                let translated = say(&mut engine, true)
                    .ok()
                    .filter(|text| !text.trim().is_empty());
                (Ok(text), translated)
            }
            other => (other, None),
        },
        Err(_) => (Err("Local transcription is busy; try again".into()), None),
    };
    samples.fill(0.0);
    if watch.stopped() {
        return Err(transcription_watch::STOPPED.into());
    }
    let mut transcript = captured_transcript(result?, count)?;
    transcript.translated_text = translated;
    Ok(transcript)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
async fn dictation_transcribe_audio_file() -> Result<DictationTranscript, String> {
    Err("Local audio transcription is available in the macOS desktop app".into())
}

/// Transcribes a whole audio file, telling `watch` how far it is. Whisper reports that itself; the other models get the
/// sound in pieces of about half a minute, cut in pauses.
#[cfg(target_os = "macos")]
fn transcribe_file_samples(
    engine: &mut speech_model::SpeechModel<DictationEngine>,
    model: DictationModel,
    samples: &[f32],
    translate_to_english: bool,
    spoken_language: Option<&str>,
    hints: &dictation_quality::DecodeHints,
    watch: &Arc<transcription_watch::Watch>,
) -> Result<String, String> {
    use transcription_watch::{Live, Step};

    let trimmed = dictation_quality::trim_silence(samples);
    if !trimmed.had_speech {
        return Ok(String::new());
    }
    let pieces = if model.whisper_variant().is_some() {
        vec![trimmed.range]
    } else {
        transcription_watch::pieces(&dictation_quality::speech_runs(samples))
            .iter()
            .map(|piece| transcription_watch::padded(piece, samples.len()))
            .collect()
    };
    if !engine.is_loaded() {
        watch.step(Step::Loading);
        engine.get_or_load()?;
    }
    let step = if translate_to_english {
        Step::Translating
    } else {
        Step::Transcribing
    };
    let total = samples.len() as u64;
    let mut said: Vec<String> = Vec::with_capacity(pieces.len());
    for piece in pieces {
        if watch.stopped() {
            return Err(transcription_watch::STOPPED.into());
        }
        let live = Live {
            watch: Arc::clone(watch),
            step,
            range: piece.start as u64..piece.end as u64,
            total,
        };
        live.percent(0);
        let text = decode_speech(
            engine,
            model,
            &samples[piece],
            translate_to_english,
            spoken_language,
            hints,
            Some(&live),
        )?;
        live.percent(100);
        said.push(text.trim().to_string());
    }
    said.retain(|text| !text.is_empty());
    Ok(said.join(" "))
}

/// Ends the file or the interrupted recording being transcribed. False when there is none.
#[tauri::command]
fn dictation_transcription_stop() -> bool {
    #[cfg(target_os = "macos")]
    {
        transcription_watch::stop()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_capture_stop(
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationTranscript, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation capture is unavailable".to_string())?;
    stop_capture_locked(&mut current)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_capture_stop() -> Result<DictationTranscript, String> {
    Err("Local dictation capture is unavailable on this platform".into())
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn quick_access_transcribe(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<DictationRuntime>();
        let mut current = runtime
            .0
            .lock()
            .map_err(|_| "Dictation capture is unavailable".to_string())?;
        quick_capture_preflight(
            current.capture_active,
            current.tray_capture_generation.is_some(),
            current.meeting_recording,
            current.hotkey_state != HotkeyState::Disabled,
        )?;
        if current.capture_active {
            let Some(generation) = current.tray_capture_generation.take() else {
                return Err(
                    "Stop the current recording in OfficeKit before starting quick dictation"
                        .into(),
                );
            };
            let _ = workspace_native::quick_access_recording(app.clone(), false);
            if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
                unsafe {
                    officekit_dictation_stop_capture();
                    officekit_dictation_clear_samples();
                }
                current.set_capture_active(false);
                current.clear_session_text();
                return Err("Dictation cancelled; no text was pasted.".into());
            }
            unsafe { officekit_dictation_overlay_processing(generation) };
            match stop_capture_locked(&mut current) {
                Ok(mut transcript) => {
                    if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
                        return Err("Dictation cancelled; no text was pasted.".into());
                    }
                    transcript.capture_generation = Some(generation);
                    app.emit("dictation-transcript", transcript).map_err(|_| {
                        "The transcript could not be delivered to OfficeKit".to_string()
                    })?;
                    Ok(serde_json::json!({"recording":false}))
                }
                Err(error) => {
                    unsafe { officekit_dictation_overlay_finish(generation) };
                    let failure = attempt_failure_payload(&mut current, &error);
                    let _ = app.emit("dictation-attempt-failed", failure);
                    Err(error)
                }
            }
        } else {
            let generation = unsafe { officekit_dictation_overlay_begin() };
            if let Err(error) = start_capture_locked(&mut current) {
                unsafe { officekit_dictation_overlay_finish(generation) };
                return Err(error);
            }
            current.tray_capture_generation = Some(generation);
            drop(current);
            let _ = workspace_native::quick_access_recording(app.clone(), true);
            let preview_app = app.clone();
            let _ = thread::Builder::new()
                .name("officekit-tray-preview".into())
                .spawn(move || run_dictation_preview(preview_app, generation));
            Ok(serde_json::json!({"recording":true}))
        }
    })
    .await
    .map_err(|_| "Quick dictation is unavailable".to_string())?
}

fn quick_capture_preflight(
    capture_active: bool,
    has_target: bool,
    meeting: bool,
    shortcut: bool,
) -> Result<bool, String> {
    if meeting {
        return Err("Stop the meeting recording before using quick dictation".into());
    }
    if shortcut {
        return Err(
            "Use the enabled push-to-talk shortcut, or turn it off before starting quick dictation"
                .into(),
        );
    }
    if capture_active && !has_target {
        return Err(
            "Stop the current recording in OfficeKit before starting quick dictation".into(),
        );
    }
    Ok(capture_active)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
async fn quick_access_transcribe() -> Result<serde_json::Value, String> {
    Err("Local dictation is unavailable on this platform".into())
}

#[cfg(target_os = "macos")]
fn transcribe_samples_buffer(
    engine: &mut speech_model::SpeechModel<DictationEngine>,
    model: DictationModel,
    samples: &[f32],
    translate_to_english: bool,
    spoken_language: Option<&str>,
    hints: &dictation_quality::DecodeHints,
) -> Result<String, String> {
    let trimmed = dictation_quality::trim_silence(samples);
    if !trimmed.had_speech {
        return Ok(String::new());
    }
    let samples = &samples[trimmed.range];
    decode_speech(
        engine,
        model,
        samples,
        translate_to_english,
        spoken_language,
        hints,
        None,
    )
}

/// Decodes audio already known to be speech, without checking it for silence again. With `live`, Whisper says how far it
/// is and gives up when it is told to stop; the other models run to the end of what they were given.
#[cfg(target_os = "macos")]
fn decode_speech(
    engine: &mut speech_model::SpeechModel<DictationEngine>,
    model: DictationModel,
    samples: &[f32],
    translate_to_english: bool,
    spoken_language: Option<&str>,
    hints: &dictation_quality::DecodeHints,
    live: Option<&transcription_watch::Live>,
) -> Result<String, String> {
    let engine = engine.get_or_load()?;
    match model {
        DictationModel::Qwen3Asr => match engine {
            DictationEngine::Fluid(engine) => transcribe_qwen3_chunks(samples, |chunk| {
                engine
                    .qwen3_transcribe_samples(chunk, None)
                    .map(|result| result.text)
                    .map_err(|_| "Local Qwen3 transcription failed".to_string())
            }),
            _ => Err("The selected speech engine is unavailable".into()),
        },
        DictationModel::Nemotron35Asr => match engine {
            _ if translate_to_english => {
                Err("Choose Whisper Medium or Large v3 to translate speech into English".into())
            }
            DictationEngine::Fluid(engine) => engine
                .nemotron_transcribe(samples, dictation::nemotron_language(spoken_language))
                .map_err(|_| "Local Nemotron transcription failed".to_string()),
            _ => Err("The selected speech engine is unavailable".into()),
        },
        DictationModel::SenseVoiceSmall => match engine {
            _ if translate_to_english => {
                Err("Choose Whisper Medium or Large v3 to translate speech into English".into())
            }
            DictationEngine::Fluid(engine) => {
                let language = dictation::sensevoice_language_index(spoken_language);
                dictation::transcribe_sensevoice_chunks(samples, |chunk| {
                    engine
                        .sensevoice_transcribe(chunk, language)
                        .map_err(|_| "Local SenseVoice transcription failed".to_string())
                })
            }
            _ => Err("The selected speech engine is unavailable".into()),
        },
        DictationModel::TinyAsr => match engine {
            _ if translate_to_english => {
                Err("Choose Whisper Medium or Large v3 to translate speech into English".into())
            }
            DictationEngine::Tiny(engine) => engine.transcribe(samples, spoken_language),
            _ => Err("The selected speech engine is unavailable".into()),
        },
        DictationModel::WhisperTiny
        | DictationModel::WhisperBase
        | DictationModel::WhisperSmall
        | DictationModel::WhisperMedium
        | DictationModel::WhisperLargeV3
        | DictationModel::WhisperLargeV3Turbo
        | DictationModel::WhisperLargeV3TurboQ5 => match engine {
            DictationEngine::Whisper(context) => {
                if translate_to_english && !model.whisper_supports_english_translation() {
                    return Err(
                        "Choose Whisper Medium or Large v3 to translate speech into English".into(),
                    );
                }
                let mut state = context
                    .create_state()
                    .map_err(|_| "Could not start the local Whisper decoder".to_string())?;
                let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
                params.set_n_threads(
                    std::thread::available_parallelism()
                        .map(|parallelism| parallelism.get())
                        .unwrap_or(4)
                        .clamp(1, 8) as i32,
                );
                params.set_no_context(true);
                params.set_no_timestamps(true);
                params.set_translate(translate_to_english);
                params.set_language(spoken_language);
                if let Some(prompt) = hints.prompt.as_deref() {
                    params.set_initial_prompt(prompt);
                }
                params.set_print_progress(false);
                params.set_print_realtime(false);
                params.set_print_timestamps(false);
                if let Some(live) = live {
                    let told = live.clone();
                    params.set_progress_callback_safe(move |percent| told.percent(percent));
                    // whisper-rs's own safe abort callback reads its closure as the wrong type. The flag lives in
                    // `live`, which outlives this call.
                    unsafe {
                        params.set_abort_callback(Some(whisper_told_to_stop));
                        params.set_abort_callback_user_data(
                            std::ptr::from_ref(live.watch.flag()).cast_mut().cast(),
                        );
                    }
                }
                state.full(params, samples).map_err(|_| {
                    if live.is_some_and(|live| live.watch.stopped()) {
                        transcription_watch::STOPPED.to_string()
                    } else {
                        "Local Whisper transcription failed".to_string()
                    }
                })?;
                let text = state
                    .as_iter()
                    .map(|segment| segment.to_string())
                    .collect::<String>()
                    .trim()
                    .to_string();
                // With a glossary prompt, near-silent audio can come back as the prompt itself.
                Ok(dictation_quality::accept_whisper_text(text, hints))
            }
            _ => Err("The selected speech engine is unavailable".into()),
        },
        DictationModel::ParakeetV2
        | DictationModel::ParakeetV3
        | DictationModel::ParakeetUnifiedEn => match engine {
            _ if translate_to_english => {
                Err("The selected speech model cannot translate audio".into())
            }
            DictationEngine::Fluid(engine) => {
                // Parakeet takes no prompt; the bridge corrects dictionary terms after decoding.
                // A failure here only means no correction, never a failed transcript.
                let decoded = if hints.correct_terms {
                    let _ = engine.set_asr_vocabulary(&hints.terms);
                    engine.transcribe_samples(samples)
                } else {
                    engine.transcribe_samples_uncorrected(samples)
                };
                decoded
                    .map(|result| result.text)
                    .map_err(|_| "Local transcription failed".to_string())
            }
            _ => Err("The selected speech engine is unavailable".into()),
        },
    }
}

/// Whisper asks this many times a second whether to give up.
#[cfg(target_os = "macos")]
unsafe extern "C" fn whisper_told_to_stop(flag: *mut std::ffi::c_void) -> bool {
    // SAFETY: `decode_speech` passes the stop flag of a `Watch` it holds until the decoder returns.
    unsafe { &*flag.cast::<AtomicBool>() }.load(Ordering::SeqCst)
}

/// Tells the menu bar that quick dictation is no longer recording.
#[cfg(target_os = "macos")]
fn show_tray_recording_stopped(app: &tauri::AppHandle) {
    let _ = workspace_native::quick_access_recording(app.clone(), false);
    let _ = app.emit(
        "quick-access-recording",
        serde_json::json!({"recording":false}),
    );
}

/// Quick dictation from the menu bar gets the held key's microphone check, run once by its preview
/// thread at `MIC_START_TIMEOUT`. Only its own tray capture is touched, under the runtime lock the
/// stop click also takes. True when the capture was abandoned.
#[cfg(target_os = "macos")]
fn abandon_silent_tray_capture(app: &tauri::AppHandle, generation: u64) -> bool {
    let Some(runtime) = app.try_state::<DictationRuntime>() else {
        return false;
    };
    let abandoned = runtime.0.lock().ok().and_then(|mut current| {
        end_capture_if_microphone_silent(&mut current, generation, CaptureOwner::Tray(generation))
    });
    let Some((failure, history)) = abandoned else {
        return false;
    };
    show_tray_recording_stopped(app);
    report_silent_microphone(app, generation, failure, history);
    true
}

/// The live session of a model that keeps one (Parakeet Unified, Nemotron 3.5). Dropping it
/// clears what the session heard, however the preview ends.
#[cfg(target_os = "macos")]
#[derive(Default)]
struct LivePreviewSession {
    engine: Option<(
        Arc<Mutex<speech_model::SpeechModel<DictationEngine>>>,
        DictationModel,
    )>,
    failed: bool,
}

#[cfg(target_os = "macos")]
impl LivePreviewSession {
    /// Gives the session new sound and returns everything it has heard. The first call
    /// starts the session.
    fn feed(
        &mut self,
        engine: &Arc<Mutex<speech_model::SpeechModel<DictationEngine>>>,
        model_kind: DictationModel,
        spoken_language: Option<&str>,
        samples: &[f32],
    ) -> Result<String, String> {
        let nemotron = model_kind == DictationModel::Nemotron35Asr;
        let mut model = engine
            .lock()
            .map_err(|_| "The local speech model is unavailable".to_string())?;
        let DictationEngine::Fluid(fluid) = model.get_or_load()? else {
            return Err("The selected speech engine is unavailable".into());
        };
        if self.engine.is_none() {
            if nemotron {
                fluid.nemotron_live_start(dictation::nemotron_language(spoken_language))
            } else {
                fluid.unified_live_start()
            }
            .map_err(|_| "The live preview could not start".to_string())?;
            self.engine = Some((Arc::clone(engine), model_kind));
        }
        if nemotron {
            fluid.nemotron_live_feed(samples)
        } else {
            fluid.unified_live_feed(samples)
        }
        .map_err(|_| "The live preview failed".to_string())
    }
}

#[cfg(target_os = "macos")]
impl Drop for LivePreviewSession {
    fn drop(&mut self) {
        let Some((engine, model_kind)) = self.engine.take() else {
            return;
        };
        if let Ok(mut model) = engine.lock() {
            if model.is_loaded() {
                if let Ok(DictationEngine::Fluid(fluid)) = model.get_or_load() {
                    if model_kind == DictationModel::Nemotron35Asr {
                        fluid.nemotron_live_stop();
                    } else {
                        fluid.unified_live_stop();
                    }
                }
            }
        };
    }
}

/// Copies part of the capture. None when the capture no longer holds all of it.
#[cfg(target_os = "macos")]
fn copy_capture_range(range: std::ops::Range<usize>) -> Option<Vec<f32>> {
    let mut samples = vec![0.0_f32; range.end.checked_sub(range.start)?];
    let copied = unsafe {
        officekit_dictation_copy_samples_range(
            samples.as_mut_ptr(),
            range.start as u64,
            samples.len() as u64,
        )
    };
    if copied != samples.len() as u64 {
        samples.fill(0.0);
        return None;
    }
    Some(samples)
}

#[cfg(target_os = "macos")]
fn run_dictation_preview(app: tauri::AppHandle, generation: u64) {
    let started = Instant::now();
    let mut microphone_checked = false;
    let mut processed_samples = 0_u64;
    let mut transcript_chunks = Vec::new();
    let mut live_session = LivePreviewSession::default();
    // Speech Coach reads pitch from the same 1.5 s windows whichever way the text is made.
    let mut pitch_samples = 0_u64;
    loop {
        thread::sleep(Duration::from_millis(200));
        if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
            // Reuse the existing preview polling lifecycle. Only its own cancelled
            // tray capture may be stopped; stale previews cannot stop a newer one.
            if let Some(runtime) = app.try_state::<DictationRuntime>() {
                if let Ok(mut current) = runtime.0.lock() {
                    if current.capture_active && current.tray_capture_generation == Some(generation)
                    {
                        unsafe {
                            officekit_dictation_stop_capture();
                            officekit_dictation_clear_samples();
                        }
                        current.set_capture_active(false);
                        current.clear_session_text();
                        current.tray_capture_generation = None;
                        show_tray_recording_stopped(&app);
                        let _ = app.emit(
                            "dictation-error",
                            "Dictation cancelled; no text was pasted.",
                        );
                    }
                }
            }
            break;
        }
        if !microphone_checked && started.elapsed() >= MIC_START_TIMEOUT {
            microphone_checked = true;
            if abandon_silent_tray_capture(&app, generation) {
                break;
            }
        }
        let (capture_is_active, live_model) = app
            .try_state::<DictationRuntime>()
            .and_then(|runtime| {
                runtime
                    .0
                    .lock()
                    .ok()
                    .map(|current| (current.capture_active, current.model.keeps_live_session()))
            })
            .unwrap_or((false, false));
        if !capture_is_active {
            break;
        }
        // A session that failed falls back to window decodes for the rest of this capture.
        let live = live_model && !live_session.failed;
        // Nothing worth decoding before real sound; this also keeps the menu-bar timeout check
        // from waiting behind a preview of silence.
        if mic_signal_from_code(unsafe { officekit_dictation_capture_signal_state() })
            != MicSignal::Live
        {
            continue;
        }
        commit_ready_segment(&app, generation);
        let available_samples = unsafe { officekit_dictation_sample_count() };
        let range = if live {
            dictation::dictation_live_feed_range(processed_samples, available_samples)
        } else {
            dictation_preview_range(processed_samples, available_samples)
        };
        let Some(range) = range else {
            continue;
        };
        let Some(mut samples) = copy_capture_range(range) else {
            processed_samples = available_samples;
            continue;
        };
        let Some(runtime) = app.try_state::<DictationRuntime>() else {
            samples.fill(0.0);
            break;
        };
        let Ok(current) = runtime.0.lock() else {
            samples.fill(0.0);
            break;
        };
        if !current.capture_active {
            samples.fill(0.0);
            break;
        }
        let model = current.model;
        let spoken_language = current.spoken_language.clone();
        // Preview text is replaced by the final decode, so it skips Parakeet's correction pass.
        let hints = dictation_quality::decode_hints(
            &current.vocabulary_terms,
            current.focus_app_name().as_deref(),
        )
        .for_preview();
        let engine = current.engine.clone();
        let commit_state = Arc::clone(&current.commit_state);
        drop(current);
        let result = engine.and_then(|engine| {
            if live {
                return Some(live_session.feed(
                    &engine,
                    model,
                    spoken_language.as_deref(),
                    &samples,
                ));
            }
            engine.lock().ok().map(|mut engine| {
                transcribe_samples_buffer(
                    &mut engine,
                    model,
                    &samples,
                    false,
                    spoken_language.as_deref(),
                    &hints,
                )
            })
        });
        if live && !matches!(result, Some(Ok(_))) {
            live_session.failed = true;
        }
        // A live feed is too short to read pitch from, so the Coach gets its usual window.
        let mut pitch_window = if live {
            dictation_preview_range(pitch_samples, available_samples).and_then(copy_capture_range)
        } else {
            None
        };
        let pitch_source = if live {
            pitch_window.as_deref()
        } else {
            Some(samples.as_slice())
        };
        if pitch_source.is_some() {
            pitch_samples = available_samples;
        }
        let coach_pitch = app
            .try_state::<speech_coach::CoachRuntime>()
            .and_then(|coach| {
                speech_coach::current_status(&coach)
                    .ok()
                    .filter(|status| status.settings.enabled && !status.settings.paused)
                    .and_then(|_| speech_coach::estimate_pitch_stats(pitch_source?, 16_000))
            });
        if let Some(window) = pitch_window.as_mut() {
            window.fill(0.0);
        }
        if let Some(pitch) = coach_pitch {
            unsafe {
                officekit_dictation_coach_pitch_stats(pitch.median_hz, pitch.range_hz, generation)
            };
        }
        samples.fill(0.0);
        processed_samples = available_samples;
        let Some(Ok(text)) = result else { continue };
        let text = text.trim();
        if text.is_empty() || unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
            continue;
        }
        let Ok(current) = runtime.0.lock() else { break };
        if !current.capture_active {
            break;
        }
        // A live session returns everything heard so far; window decodes are joined here.
        let preview = if live {
            text.to_string()
        } else {
            transcript_chunks.push(text.to_string());
            merge_qwen3_transcript_chunks(&transcript_chunks)
        };
        unsafe {
            officekit_dictation_overlay_transcript(
                preview.as_ptr(),
                preview.len() as u64,
                generation,
            )
        };
        let finalized_text = commit_state
            .lock()
            .ok()
            .map(|state| state.committed_text())
            .unwrap_or_default();
        if !finalized_text.is_empty() {
            if let Some(coach) = app.try_state::<speech_coach::CoachRuntime>() {
                let voiced_seconds = unsafe { officekit_dictation_coach_speech_seconds() };
                let mut workspace_pace = None;
                if let Some((pace, target_min, target_max)) =
                    speech_coach::pace_reading(&coach, &finalized_text, voiced_seconds)
                {
                    workspace_pace = Some(pace);
                    unsafe {
                        officekit_dictation_coach_pace(pace, target_min, target_max, generation)
                    };
                }
                // Speech Coach shows corrections and improvements in the private Live Workspace as you speak.
                if speech_coach::attach_on_dictation() {
                    coach_workspace::open_for_dictation(&app, generation);
                    if let Some(workspace) =
                        app.try_state::<coach_workspace::CoachWorkspaceRuntime>()
                    {
                        if workspace.record_transcript(generation, &finalized_text, workspace_pace)
                        {
                            pump_coach_workspace_checks(&app);
                        }
                    }
                }
                if let Some(cue) = speech_coach::live_cue(&coach, &finalized_text, voiced_seconds) {
                    unsafe {
                        officekit_dictation_coach_cue(cue.as_ptr(), cue.len() as u64, generation)
                    };
                }
                queue_speech_coach_language_suggestion(
                    &app,
                    &coach,
                    &finalized_text,
                    generation,
                    true,
                    None,
                );
            }
        }
        let _ = app.emit("dictation-preview", DictationPreview { text: preview });
    }
}

#[cfg(target_os = "macos")]
const COACH_ANALYSIS_MAX_SAMPLES: usize = 15 * 16_000;

#[cfg(target_os = "macos")]
fn queue_speech_coach_language_suggestion(
    app: &tauri::AppHandle,
    coach: &speech_coach::CoachRuntime,
    transcript: &str,
    capture_generation: u64,
    requires_active_dictation: bool,
    standalone_epoch: Option<u64>,
) {
    if SPEECH_COACH_LANGUAGE_SUGGESTION_PENDING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let Some((focus, sentence)) = speech_coach::reserve_language_suggestion(coach, transcript)
    else {
        SPEECH_COACH_LANGUAGE_SUGGESTION_PENDING.store(false, Ordering::Release);
        return;
    };
    let app = app.clone();
    thread::spawn(move || {
        let focus_code = match focus {
            speech_coach::CoachFocus::Grammar => 1,
            speech_coach::CoachFocus::Vocabulary => 2,
            _ => {
                SPEECH_COACH_LANGUAGE_SUGGESTION_PENDING.store(false, Ordering::Release);
                return;
            }
        };
        let mut output = [0_u8; 1_024];
        let written = unsafe {
            officekit_dictation_language_suggestion(
                sentence.as_ptr(),
                sentence.len() as u64,
                focus_code,
                output.as_mut_ptr(),
                output.len() as u64,
                5_000,
            )
        };
        let suggestion = usize::try_from(written)
            .ok()
            .filter(|length| *length > 0 && *length <= output.len())
            .and_then(|length| String::from_utf8(output[..length].to_vec()).ok())
            .and_then(|response| {
                speech_coach::validate_language_suggestion(focus, &sentence, &response)
            });
        output.fill(0);
        if let (Some(coach), Some(suggestion)) =
            (app.try_state::<speech_coach::CoachRuntime>(), suggestion)
        {
            let generation = unsafe { officekit_dictation_overlay_generation() };
            let origin_active = if requires_active_dictation {
                unsafe { officekit_dictation_overlay_valid(capture_generation) != 0 }
            } else {
                standalone_epoch.is_some_and(|epoch| {
                    speech_coach::standalone_analysis_is_current(&coach, epoch)
                })
            };
            if speech_coach::language_cue_capture_is_current(
                capture_generation,
                generation,
                origin_active,
            ) {
                speech_coach::publish_language_suggestion(
                    &coach,
                    focus,
                    &suggestion.pattern_id,
                    capture_generation,
                    standalone_epoch,
                    || unsafe {
                        officekit_dictation_coach_cue(
                            suggestion.message.as_ptr(),
                            suggestion.message.len() as u64,
                            generation,
                        )
                    },
                );
            }
        }
        SPEECH_COACH_LANGUAGE_SUGGESTION_PENDING.store(false, Ordering::Release);
    });
}

#[cfg(target_os = "macos")]
static COACH_PANEL_APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

/// The close button on the Listen In panel: ends the solo session and closes the Live Workspace.
/// Speech Coach itself stays on.
#[cfg(target_os = "macos")]
extern "C" fn on_coach_panel_close() {
    let Some(app) = COACH_PANEL_APP.get().cloned() else {
        return;
    };
    // Off the main thread: ending the session waits on the audio lifecycle lock.
    thread::spawn(move || {
        if let Some(coach) = app.try_state::<speech_coach::CoachRuntime>() {
            let _ = speech_coach::speech_coach_set_listen_in(&coach, false);
        }
        coach_workspace::close_window(&app);
    });
}

/// Swift says the menu bar's Speech Coach row may have changed (0 none, 1 Hide, 2 Show).
#[cfg(target_os = "macos")]
extern "C" fn on_coach_menu_row(code: i32) {
    if let Some(app) = COACH_PANEL_APP.get() {
        workspace_native::set_coach_menu_row(app, code);
    }
}

/// The menu bar's Show / Hide Speech Coach row. Swift does the work on the main thread.
pub(crate) fn toggle_coach_panel_from_menu() {
    #[cfg(target_os = "macos")]
    unsafe {
        officekit_dictation_coach_menu_toggle()
    };
}

#[cfg(target_os = "macos")]
static COACH_WORKSPACE_CHECKING: AtomicBool = AtomicBool::new(false);

/// Checks each newly completed sentence for the Live Workspace, one at a time, off the audio path.
#[cfg(target_os = "macos")]
fn pump_coach_workspace_checks(app: &tauri::AppHandle) {
    if COACH_WORKSPACE_CHECKING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        if let Some(workspace) = app.try_state::<coach_workspace::CoachWorkspaceRuntime>() {
            // Apple's on-device model coaches sentence clarity; Harper is the offline grammar fallback.
            let apple_status = unsafe { officekit_dictation_polish_status() };
            let available = apple_status == 0;
            workspace.set_apple_status(apple_status);
            workspace.set_checks_available(true);
            while workspace.is_open() {
                let Some(sentence) = workspace.next_sentence() else {
                    break;
                };
                workspace.set_checking(true);
                let response = if available {
                    let mut output = [0_u8; 8_192];
                    let written = unsafe {
                        officekit_dictation_language_suggestion(
                            sentence.as_ptr(),
                            sentence.len() as u64,
                            3, // Whole-sentence clarity coaching, separate from brief HUD cues.
                            output.as_mut_ptr(),
                            output.len() as u64,
                            15_000,
                        )
                    };
                    let response = usize::try_from(written)
                        .ok()
                        .filter(|length| *length > 0 && *length <= output.len())
                        .and_then(|length| String::from_utf8(output[..length].to_vec()).ok());
                    output.fill(0);
                    response
                } else {
                    None
                };
                for fix in coach_grammar::check_workspace_sentence(&sentence, response.as_deref()) {
                    workspace.add_fix(fix);
                }
                workspace.set_checking(false);
            }
        }
        COACH_WORKSPACE_CHECKING.store(false, Ordering::Release);
    });
}

#[cfg(target_os = "macos")]
fn run_speech_coach_analyzer(app: tauri::AppHandle) {
    loop {
        thread::sleep(Duration::from_millis(250));
        let Some(coach) = app.try_state::<speech_coach::CoachRuntime>() else {
            break;
        };
        let Some(dictation) = app.try_state::<DictationRuntime>() else {
            break;
        };
        let coach_ready = speech_coach::current_status(&coach)
            .is_ok_and(|status| status.settings.enabled && !status.settings.paused);
        if !coach_ready {
            continue;
        }
        let Ok(current) = dictation.0.lock() else {
            continue;
        };
        let analysis_ready = speech_model_available(&current);
        speech_coach::set_analysis_ready(&coach, analysis_ready);
        // A dictation owns the microphone window, so standalone coaching steps aside for it. A
        // meeting recording does not: the coach listens to the microphone in it, never to system audio.
        let meeting_coached = speech_coach::meeting_coach_active(&coach);
        if meeting_coached && !current.meeting_recording {
            // The recording ended without Stop (a failure): close the meeting's coaching note.
            drop(current);
            finish_meeting_coaching(&app);
            continue;
        }
        // A meeting nobody is coaching has nothing to analyse, and any Listen In session pauses.
        if speech_coach::analyzer_steps_aside(
            current.capture_active,
            current.meeting_recording,
            meeting_coached,
        ) {
            drop(current);
            let _ = speech_coach::finish_standalone_session_for_runtime(&coach);
            continue;
        }
        if !analysis_ready {
            continue;
        }
        let model = current.model;
        let capture_mode_epoch = current.capture_mode_epoch;
        let spoken_language = current.spoken_language.clone();
        let hints = dictation_quality::decode_hints(&current.vocabulary_terms, None);
        let Some(engine) = current.engine.clone() else {
            continue;
        };
        drop(current);
        let Some(origin_epoch) = speech_coach::standalone_analysis_epoch(&coach) else {
            continue;
        };
        let origin_generation = unsafe { officekit_dictation_overlay_generation() };

        if unsafe { officekit_dictation_coach_window_sample_count() } == 0 {
            continue;
        }
        let engine_handle = engine.clone();
        let Ok(mut engine) = engine.try_lock() else {
            continue;
        };
        let mut samples = vec![0.0_f32; COACH_ANALYSIS_MAX_SAMPLES];
        let mut speech_seconds = 0.0_f64;
        let sample_count = unsafe {
            officekit_dictation_coach_drain_window(
                samples.as_mut_ptr(),
                samples.len() as u64,
                &mut speech_seconds,
            )
        } as usize;
        if sample_count == 0 || sample_count > samples.len() {
            samples.fill(0.0);
            continue;
        }
        samples.truncate(sample_count);
        let result = transcribe_samples_buffer(
            &mut engine,
            model,
            &samples,
            false,
            spoken_language.as_deref(),
            &hints,
        );
        let pitch = speech_coach::estimate_pitch_stats(&samples, 16_000);
        let initialization_error = engine.error().map(str::to_owned);
        drop(engine);
        samples.fill(0.0);
        if let Some(error) = initialization_error {
            report_speech_model_failure(&app, &engine_handle, &error, 0.0);
            continue;
        }
        let Ok(text) = result else { continue };
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let Ok(dictation_mode) = dictation.0.lock() else {
            continue;
        };
        let overlay_generation = unsafe { officekit_dictation_overlay_generation() };
        if !speech_coach::standalone_window_matches_capture(
            capture_mode_epoch,
            dictation_mode.capture_mode_epoch,
            origin_generation,
            overlay_generation,
            speech_coach::analyzer_window_is_standalone(
                dictation_mode.capture_active,
                dictation_mode.meeting_recording,
            ),
        ) || !speech_coach::standalone_analysis_is_current(&coach, origin_epoch)
        {
            continue;
        }
        if !speech_coach::record_standalone_segment(
            &coach,
            text,
            speech_seconds,
            pitch,
            origin_epoch,
        ) {
            continue;
        }
        let generation = origin_generation;
        let mut workspace_pace = None;
        let published = speech_coach::publish_standalone_feedback(
            &coach,
            origin_epoch,
            text,
            speech_seconds,
            pitch,
            |pace, pitch, cue| {
                workspace_pace = pace.map(|(wpm, _, _)| wpm);
                if unsafe { officekit_dictation_overlay_generation() } != generation {
                    return;
                }
                if let Some((pace, target_min, target_max)) = pace {
                    unsafe {
                        officekit_dictation_coach_pace(pace, target_min, target_max, generation);
                    }
                }
                if let Some(pitch) = pitch {
                    unsafe {
                        officekit_dictation_coach_pitch_stats(
                            pitch.median_hz,
                            pitch.range_hz,
                            generation,
                        );
                    }
                }
                if let Some(cue) = cue {
                    unsafe {
                        officekit_dictation_coach_cue(cue.as_ptr(), cue.len() as u64, generation);
                    }
                }
            },
        );
        if !published {
            continue;
        }
        drop(dictation_mode);
        if let Some(workspace) = app.try_state::<coach_workspace::CoachWorkspaceRuntime>() {
            if workspace.record_segment(text, workspace_pace) {
                pump_coach_workspace_checks(&app);
            }
        }
        queue_speech_coach_language_suggestion(
            &app,
            &coach,
            text,
            generation,
            false,
            Some(origin_epoch),
        );
    }
}

/// How a meeting recording ended: `Stopped` keeps its transcript, `Abandoned` has nothing to keep.
#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_meeting_record_start(
    app: tauri::AppHandle,
    runtime: State<'_, DictationRuntime>,
    source: Option<String>,
    owner: Option<meeting_spool::Owner>,
) -> Result<DictationMeetingStatus, String> {
    let source_str = source.unwrap_or_else(|| "microphone".into());
    let is_dual = source_str == "dual";

    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation state is unavailable".to_string())?;

    if current.meeting_recording {
        return Err("A meeting recording is already active".into());
    }
    if current.capture_active {
        return Err("Stop the current recording before starting a meeting".into());
    }
    register_deferred_speech_model(&mut current)?;
    if !speech_model_available(&current) {
        return Err("Prepare the local speech model before recording a meeting".into());
    }
    if microphone_permission_from_code(unsafe {
        officekit_dictation_microphone_permission_status()
    }) != MicrophonePermission::Granted
    {
        return Err("Allow microphone access before recording a meeting".into());
    }
    if is_dual && unsafe { officekit_dictation_screen_recording_permission_status() } != 0 {
        return Err("Allow Screen & System Audio Recording access in System Settings for dual meeting capture".into());
    }
    let busy = meeting_recorder::Busy::take()
        .ok_or("The last recording is still being transcribed. Try again in a moment")?;

    let start_code =
        unsafe { officekit_dictation_start_meeting_capture(if is_dual { 1 } else { 0 }) };
    if let Some(err) = capture_start_error_from_code(start_code) {
        return Err(match err {
            CaptureStartError::AlreadyActive
                if app
                    .try_state::<speech_coach::CoachRuntime>()
                    .is_some_and(|coach| speech_coach::listen_in_active(&coach)) =>
            {
                "Speech Coach is listening. End it before recording a meeting"
            }
            CaptureStartError::AlreadyActive => "Audio recording is already active",
            CaptureStartError::PermissionDenied => "Allow microphone access to record audio",
            CaptureStartError::NoInputDevice => "No microphone is connected. Connect a microphone and select it in macOS Sound settings.",
            _ => "Meeting audio recording could not be started",
        }
        .into());
    }

    current.meeting_recording = true;
    forget_last_call();
    current.set_capture_active(true);
    let (tx, rx) = std::sync::mpsc::channel();
    current.meeting_stop_tx = Some(tx);
    drop(current);

    let owner = owner.unwrap_or(meeting_spool::Owner::Meeting);
    if meeting_recorder::spawn(app.clone(), rx, busy, owner, is_dual).is_err() {
        unsafe { officekit_dictation_stop_capture() };
        if let Ok(mut current) = runtime.0.lock() {
            current.meeting_recording = false;
            current.set_capture_active(false);
            current.meeting_stop_tx = None;
        }
        return Err("Meeting recorder thread could not be started".into());
    }
    // Only a recording that is really running gets coached, so a failed start leaves nothing behind.
    attach_coach_to_meeting(&app);

    Ok(DictationMeetingStatus {
        is_recording: true,
        source: source_str,
        duration_seconds: 0.0,
    })
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_meeting_record_stop(
    _app: tauri::AppHandle,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationMeetingStatus, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation state is unavailable".to_string())?;

    if !current.meeting_recording {
        return Ok(DictationMeetingStatus {
            is_recording: false,
            source: "microphone".into(),
            duration_seconds: 0.0,
        });
    }

    let recorder = current.meeting_stop_tx.take();
    let last_audio = meeting_recorder::stop_capture_and_take_audio();
    current.meeting_recording = false;
    current.set_capture_active(false);
    drop(current);
    // However it was stopped, the main window shows the saved-meeting card at once (approved mock
    // meeting-saved-popup, 2026-12-16); "dictation-meeting-stopped" follows once the last seconds are transcribed.
    let _ = _app.emit("dictation-meeting-stopping", ());

    if let Some(recorder) = recorder {
        let _ = recorder.send(last_audio);
    }
    // Saves the one coaching note for this meeting, with its corrections.
    finish_meeting_coaching(&_app);

    Ok(DictationMeetingStatus {
        is_recording: false,
        source: "microphone".into(),
        duration_seconds: 0.0,
    })
}

/// Starts one source of the running recording again: 0 the microphone, 1 this Mac's audio.
#[cfg(target_os = "macos")]
#[tauri::command]
async fn dictation_meeting_restart_source(source: String) -> Result<(), String> {
    let source = match source.as_str() {
        "microphone" => meeting_recorder::Source::Microphone,
        "system" => meeting_recorder::Source::System,
        _ => return Err("Unknown audio source".into()),
    };
    tauri::async_runtime::spawn_blocking(move || meeting_recorder::restart(source))
        .await
        .map_err(|_| "The audio source could not be started".to_string())?
}

/// Recordings a crash or a failed transcription left unfinished, newest first.
#[cfg(target_os = "macos")]
#[tauri::command]
async fn dictation_meeting_interrupted(
    app: tauri::AppHandle,
) -> Result<Vec<meeting_spool::Interrupted>, String> {
    tauri::async_runtime::spawn_blocking(move || meeting_recorder::interrupted(&app))
        .await
        .map_err(|_| "Unfinished recordings could not be read".to_string())?
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn dictation_meeting_finish_interrupted(
    app: tauri::AppHandle,
    id: String,
) -> Result<meeting_recorder::Stopped, String> {
    tauri::async_runtime::spawn_blocking(move || meeting_recorder::finish_interrupted(&app, &id))
        .await
        .map_err(|_| "The recording could not be transcribed. It is still saved".to_string())?
}

/// Deletes a recording's temporary audio: its transcript is saved, or the person chose Delete.
#[cfg(target_os = "macos")]
#[tauri::command]
async fn dictation_meeting_delete_recording(
    app: tauri::AppHandle,
    id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || meeting_recorder::delete(&app, &id))
        .await
        .map_err(|_| "The recording could not be deleted".to_string())?
}

/// While Speech Coach is on, it coaches a meeting recording from the microphone only and opens the
/// Live Workspace. Off, paused or unavailable, the meeting records exactly as before.
#[cfg(target_os = "macos")]
fn attach_coach_to_meeting(app: &tauri::AppHandle) {
    speech_coach::attach_to_meeting(
        speech_coach::attach_on_dictation(),
        // 0 joined; anything else (1 not a meeting capture, 2 already coaching) did not.
        || unsafe { officekit_dictation_coach_start_for_meeting() } == 0,
        || {
            app.try_state::<speech_coach::CoachRuntime>()
                .is_some_and(|coach| speech_coach::set_meeting_coach(&coach, true))
        },
        || {
            if coach_workspace::open_window(app).is_ok() {
                if let Some(workspace) = app.try_state::<coach_workspace::CoachWorkspaceRuntime>() {
                    workspace.set_meeting(true);
                }
            }
        },
        speech_coach::release_attached_coach,
    );
}

/// Ends coaching of a meeting recording: its note keeps the Live Workspace's corrections, and the
/// main window learns the note's id so the saved meeting can show them in its Coaching tab.
#[cfg(target_os = "macos")]
fn finish_meeting_coaching(app: &tauri::AppHandle) {
    let Some(coach) = app.try_state::<speech_coach::CoachRuntime>() else {
        return;
    };
    let corrections = app
        .try_state::<coach_workspace::CoachWorkspaceRuntime>()
        .map(|workspace| workspace.meeting_corrections())
        .unwrap_or_default();
    speech_coach::set_meeting_corrections(&coach, corrections);
    speech_coach::set_meeting_coach(&coach, false);
    if let Some(session_id) = speech_coach::take_saved_meeting_session(&coach) {
        let _ = app.emit(
            "speech-coach-meeting-saved",
            serde_json::json!({ "sessionId": session_id }),
        );
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_meeting_status(
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationMeetingStatus, String> {
    let current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation state is unavailable".to_string())?;
    Ok(DictationMeetingStatus {
        is_recording: current.meeting_recording,
        source: "microphone".into(),
        duration_seconds: 0.0,
    })
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_screen_recording_permission() -> DictationScreenRecordingStatus {
    let granted = unsafe { officekit_dictation_screen_recording_permission_status() } == 0;
    DictationScreenRecordingStatus {
        permission: if granted { "granted" } else { "denied" },
        message: if granted {
            "Screen and system audio recording is allowed."
        } else {
            "Allow Screen & System Audio Recording in System Settings for dual meeting audio."
        },
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_request_screen_recording_permission() -> DictationScreenRecordingStatus {
    unsafe { officekit_dictation_request_screen_recording_permission() };
    dictation_screen_recording_permission()
}

/// The Record button on a meeting or call reminder: the same local recorder as Meeting Recorder.
#[cfg(target_os = "macos")]
pub(crate) fn start_meeting_recording_from_reminder(app: &tauri::AppHandle) -> Result<(), String> {
    start_meeting_recording_natively(app)
}

/// A meeting recording started outside the page (the reminder's Record, Quick Controls, the launcher). The page is
/// told it is a meeting, so it is saved as one and its notes are made; before this the page guessed from the audio
/// tool last shown and saved it as a Voice recording without notes (reported 2026-12-16).
#[cfg(target_os = "macos")]
fn start_meeting_recording_natively(app: &tauri::AppHandle) -> Result<(), String> {
    let source = meeting_recorder::native_source(
        unsafe { officekit_dictation_screen_recording_permission_status() } == 0,
    );
    dictation_meeting_record_start(
        app.clone(),
        app.state(),
        Some(source.into()),
        Some(meeting_spool::Owner::Meeting),
    )?;
    let _ = app.emit(
        "dictation-meeting-started",
        serde_json::json!({ "owner": "meeting", "source": source }),
    );
    Ok(())
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn start_meeting_recording_from_reminder(_app: &tauri::AppHandle) -> Result<(), String> {
    Err("Meeting recording is only supported on macOS".into())
}

/// The Coach me button on a call or meeting reminder: the same Listen In session as Quick
/// Controls, with the Live Workspace. It records nothing; the call is coached from the microphone.
/// Like Quick Controls' Listen In it turns Speech Coach on and uses the Practice context; it refuses
/// while a meeting recording or another coached session already has the microphone.
#[cfg(target_os = "macos")]
pub(crate) fn start_coach_from_reminder(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(reason) = app
        .try_state::<speech_coach::CoachRuntime>()
        .and_then(|coach| {
            speech_coach::coach_me_blocker_for_runtime(&coach, meeting_recording_active(app))
        })
    {
        return Err(reason.into());
    }
    let status = speech_coach::speech_coach_status(app.state())?;
    if !status.settings.enabled || status.settings.paused {
        speech_coach::speech_coach_set_enabled(app.clone(), app.state(), true)?;
    }
    let status = speech_coach::speech_coach_status(app.state())?;
    speech_coach::speech_coach_configure(
        app.state(),
        listen_in_practice_settings(status.settings),
    )?;
    register_speech_model(app)?;
    speech_coach::speech_coach_set_listen_in(&app.state(), true)?;
    // From here the session ends with the call, whichever way the person or the call ends it.
    speech_coach::mark_coach_me(&app.state());
    coach_workspace::open_window(app)?;
    Ok(())
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn start_coach_from_reminder(_app: &tauri::AppHandle) -> Result<(), String> {
    Err("Speech Coach is only supported on macOS".into())
}

/// Called every second. While a Coach me session runs it reads whether a call app holds the
/// microphone (whatever the record offer says) and ends the session, saving its note, once a call
/// that was there has gone for a while.
pub(crate) fn coach_me_call_tick(app: &tauri::AppHandle) {
    let Some(coach) = app.try_state::<speech_coach::CoachRuntime>() else {
        return;
    };
    if !speech_coach::coach_me_active(&coach) {
        return;
    }
    speech_coach::coach_me_tick(&coach, call_detect::current_call().is_some());
}

static CALL_END: Mutex<Option<call_detect::CallEnd>> = Mutex::new(None);

/// A new recording knows nothing of the last one's call, even when it starts before the next tick.
#[cfg(target_os = "macos")]
fn forget_last_call() {
    *CALL_END
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
}

/// Called every second. While a meeting is recorded it notices the call app letting go of the microphone and tells
/// the page, which asks whether to stop. Which app holds the microphone is read only while recording.
pub(crate) fn meeting_call_tick(app: &tauri::AppHandle) {
    #[derive(Clone, serde::Serialize)]
    struct Ended {
        app: Option<&'static str>,
    }
    let recording = meeting_recording_active(app);
    let call = if recording {
        call_detect::current_call()
    } else {
        None
    };
    let change = CALL_END
        .lock()
        .ok()
        .and_then(|mut end| end.get_or_insert_default().tick(recording, call));
    let _ = match change {
        Some(call_detect::CallChange::Ended(name)) => {
            app.emit_to("main", "meeting-call-ended", Ended { app: name })
        }
        Some(call_detect::CallChange::Back) => app.emit_to("main", "meeting-call-back", ()),
        None => Ok(()),
    };
}

#[cfg(target_os = "macos")]
pub(crate) fn meeting_recording_active(app: &tauri::AppHandle) -> bool {
    app.try_state::<DictationRuntime>()
        .and_then(|state| state.0.lock().ok().map(|state| state.meeting_recording))
        .unwrap_or(false)
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn meeting_recording_active(_app: &tauri::AppHandle) -> bool {
    false
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_meeting_record_start() -> Result<DictationMeetingStatus, String> {
    Err("Meeting recording is only supported on macOS".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_meeting_restart_source() -> Result<(), String> {
    Err("Meeting recording is only supported on macOS".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_meeting_interrupted() -> Vec<serde_json::Value> {
    Vec::new()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_meeting_finish_interrupted() -> Result<serde_json::Value, String> {
    Err("Meeting recording is only supported on macOS".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_meeting_delete_recording() -> Result<(), String> {
    Err("Meeting recording is only supported on macOS".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_meeting_record_stop() -> Result<DictationMeetingStatus, String> {
    Err("Meeting recording is only supported on macOS".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_meeting_status() -> DictationMeetingStatus {
    DictationMeetingStatus {
        is_recording: false,
        source: "microphone".into(),
        duration_seconds: 0.0,
    }
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_screen_recording_permission() -> DictationScreenRecordingStatus {
    DictationScreenRecordingStatus {
        permission: "unavailable",
        message: "System audio recording is unavailable on this platform.",
    }
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_request_screen_recording_permission() -> DictationScreenRecordingStatus {
    dictation_screen_recording_permission()
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_hotkey_status(
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationHotkeyStatus, String> {
    let current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation shortcut status is unavailable".to_string())?;
    Ok(DictationHotkeyStatus {
        state: current.hotkey_state,
        key: current.hotkey_key,
        custom_binding: current.custom_hotkey.clone(),
    })
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_hotkey_status() -> DictationHotkeyStatus {
    DictationHotkeyStatus {
        state: HotkeyState::Disabled,
        key: DictationHotkeyKey::default(),
        custom_binding: None,
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_hotkey_configure(
    key: DictationHotkeyKey,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationHotkeyStatus, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation shortcut is unavailable".to_string())?;
    if current.hotkey_state != HotkeyState::Disabled {
        return Err("Turn off the dictation shortcut before changing its key".into());
    }
    #[cfg(target_os = "macos")]
    if current.capture_active {
        return Err("Stop the current recording before changing its key".into());
    }
    current.hotkey_key = key;
    current.custom_hotkey = None;
    Ok(DictationHotkeyStatus {
        state: current.hotkey_state,
        key,
        custom_binding: None,
    })
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_hotkey_configure_custom(
    key_code: u16,
    modifier_mask: u8,
    label: String,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationHotkeyStatus, String> {
    let binding = validate_custom_hotkey(key_code, modifier_mask, label).map_err(str::to_string)?;
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation shortcut is unavailable".to_string())?;
    if current.hotkey_state != HotkeyState::Disabled {
        return Err("Turn off the dictation shortcut before changing its key".into());
    }
    if current.capture_active {
        return Err("Stop the current recording before changing its key".into());
    }
    current.hotkey_key = DictationHotkeyKey::Custom;
    current.custom_hotkey = Some(binding.clone());
    Ok(DictationHotkeyStatus {
        state: current.hotkey_state,
        key: current.hotkey_key,
        custom_binding: Some(binding),
    })
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_hotkey_configure(key: DictationHotkeyKey) -> Result<DictationHotkeyStatus, String> {
    let _ = key;
    Err("Configurable local dictation is unavailable on this platform".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_hotkey_configure_custom(
    _key_code: u16,
    _modifier_mask: u8,
    _label: String,
) -> Result<DictationHotkeyStatus, String> {
    Err("Configurable local dictation is unavailable on this platform".into())
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_hotkey_enable(
    app: tauri::AppHandle,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationHotkeyStatus, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation shortcut is unavailable".to_string())?;
    if current.hotkey_state != HotkeyState::Disabled {
        return Ok(DictationHotkeyStatus {
            state: current.hotkey_state,
            key: current.hotkey_key,
            custom_binding: current.custom_hotkey.clone(),
        });
    }
    let selected_key = current.hotkey_key;
    let custom_binding = current.custom_hotkey.clone();
    if selected_key == DictationHotkeyKey::Custom && custom_binding.is_none() {
        return Err("Record a custom shortcut before enabling dictation".into());
    }
    let selected_label = custom_binding.as_ref().map_or_else(
        || selected_key.display_name().to_string(),
        |binding| binding.label.clone(),
    );
    if current.capture_active {
        return Err(format!(
            "Stop the current recording before enabling the {selected_label} shortcut"
        ));
    }
    register_deferred_speech_model(&mut current)?;
    if !speech_model_available(&current) {
        return Err(format!(
            "Prepare the local speech model before enabling the {selected_label} shortcut"
        ));
    }
    if microphone_permission_from_code(unsafe {
        officekit_dictation_microphone_permission_status()
    }) != MicrophonePermission::Granted
    {
        return Err(format!(
            "Allow microphone access before enabling the {selected_label} shortcut"
        ));
    }
    if accessibility_permission_from_code(unsafe { officekit_dictation_accessibility_status() })
        != AccessibilityPermission::Granted
    {
        return Err(format!(
            "Allow App control before enabling the {selected_label} shortcut"
        ));
    }

    let key_code = custom_binding
        .as_ref()
        .map_or(-1, |binding| i32::from(binding.key_code));
    let modifier_mask = custom_binding
        .as_ref()
        .map_or(0, |binding| i32::from(binding.modifier_mask));
    let monitor_code = unsafe {
        officekit_dictation_start_hotkey_monitor(selected_key.native_id(), key_code, modifier_mask)
    };
    if let Some(error) = hotkey_monitor_start_error_from_code(monitor_code) {
        if error != HotkeyMonitorStartError::AlreadyActive {
            return Err(match error {
                HotkeyMonitorStartError::AlreadyActive => {
                    "The selected shortcut monitor is already active"
                }
                HotkeyMonitorStartError::PermissionRequired => {
                    "Allow App control before enabling the selected shortcut"
                }
                HotkeyMonitorStartError::Unavailable => {
                    "The selected shortcut monitor could not be started"
                }
            }
            .into());
        }
    }
    current.hotkey_state = transition_hotkey(HotkeyState::Disabled, HotkeyEvent::Enable).state;
    drop(current);

    let monitor_app = app.clone();
    if thread::Builder::new()
        .name("officekit-dictation-hotkey".into())
        .spawn(move || run_dictation_hotkey_monitor(monitor_app))
        .is_err()
    {
        unsafe { officekit_dictation_stop_hotkey_monitor() };
        if let Ok(mut current) = runtime.0.lock() {
            current.hotkey_state = HotkeyState::Disabled;
        }
        return Err("The selected shortcut monitor could not be started".into());
    }
    let status = DictationHotkeyStatus {
        state: HotkeyState::Ready,
        key: selected_key,
        custom_binding,
    };
    // Quick controls and the tool page are separate windows: tell the others the shortcut changed.
    let _ = app.emit("dictation-hotkey-state", status.clone());
    Ok(status)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_hotkey_enable() -> Result<DictationHotkeyStatus, String> {
    Err("Local Fn dictation is unavailable on this platform".into())
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_hotkey_disable(
    app: tauri::AppHandle,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationHotkeyStatus, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation shortcut is unavailable".to_string())?;
    let mut finalize_error = None;
    if current.capture_active && !current.meeting_recording {
        let generation = current.tray_capture_generation.take();
        let was_cancelled = generation.is_some_and(
            |generation| unsafe { officekit_dictation_overlay_valid(generation) } == 0,
        );
        if was_cancelled {
            unsafe {
                officekit_dictation_stop_capture();
                officekit_dictation_clear_samples();
            }
            current.set_capture_active(false);
            current.clear_session_text();
        } else {
            if let Some(generation) = generation {
                unsafe { officekit_dictation_overlay_processing(generation) };
            }
            match stop_capture_locked(&mut current) {
                Ok(mut transcript) => {
                    transcript.capture_generation = generation;
                    if let Err(error) = app.emit("dictation-transcript", transcript) {
                        finalize_error = Some(format!("Transcript delivery failed: {error}"));
                    }
                    if let Some(generation) = generation {
                        unsafe { officekit_dictation_overlay_finish(generation) };
                    }
                }
                Err(error) => {
                    let failure = attempt_failure_payload(&mut current, &error);
                    let _ = app.emit("dictation-attempt-failed", failure);
                    finalize_error = Some(error);
                }
            }
        }
    }
    let transition = transition_hotkey(current.hotkey_state, HotkeyEvent::Disable);
    current.hotkey_state = transition.state;
    let key = current.hotkey_key;
    let custom_binding = current.custom_hotkey.clone();
    drop(current);
    unsafe {
        officekit_dictation_stop_hotkey_monitor();
        // Dictation is off: no reason to keep the microphone open for a next key press.
        officekit_dictation_release_warm_microphone();
    }
    let status = DictationHotkeyStatus {
        state: HotkeyState::Disabled,
        key,
        custom_binding,
    };
    let _ = app.emit("dictation-hotkey-state", status.clone());
    if let Some(error) = finalize_error {
        Err(error)
    } else {
        Ok(status)
    }
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_hotkey_disable() -> DictationHotkeyStatus {
    DictationHotkeyStatus {
        state: HotkeyState::Disabled,
        key: DictationHotkeyKey::default(),
        custom_binding: None,
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickControlsSnapshot {
    speech_coach: bool,
    listen_in: bool,
    speech_to_text: bool,
    window_manager: bool,
    ergonomics: bool,
    meeting_recorder: bool,
    clipboard_history: bool,
    menu_cpu: bool,
    menu_ram: bool,
    menu_storage: bool,
    menu_network: bool,
    menu_gpu: bool,
    menu_temperature: bool,
    menu_battery: bool,
    menu_bluetooth: bool,
    /// The Desktops menu-bar item (DK-1); off by default.
    desktops: bool,
    /// The current desktop's name while Desktops is on and the space list is available.
    desktops_current: Option<String>,
    /// False on a desktop Mac, so the panel leaves out the Battery switch.
    has_battery: bool,
    hud_position: speech_coach::CoachPlacement,
    /// The key held for speech to text ("Right Option", or a custom shortcut's label), shown under its switch.
    speech_to_text_shortcut: Option<String>,
    /// While "Pause all for 1 hour" is running: when the paused tools come back, in ms since 1970.
    paused_until: Option<u64>,
}

/// True when macOS reports an internal battery. Asked once; a failed check keeps the switch visible.
fn has_internal_battery() -> bool {
    static PRESENT: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *PRESENT.get_or_init(|| {
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("/usr/bin/pmset")
                .args(["-g", "batt"])
                .output()
                .map(|out| battery_in_power_report(&String::from_utf8_lossy(&out.stdout)))
                .unwrap_or(true)
        }
        #[cfg(not(target_os = "macos"))]
        {
            true
        }
    })
}

fn battery_in_power_report(report: &str) -> bool {
    report.contains("InternalBattery")
}

fn listen_in_practice_settings(
    mut settings: speech_coach::CoachSettings,
) -> speech_coach::CoachSettings {
    settings.context = speech_coach::CoachContext::Practice;
    settings
}

fn quick_controls_snapshot(app: &tauri::AppHandle) -> Result<QuickControlsSnapshot, String> {
    let coach = speech_coach::speech_coach_status(app.state())?;
    let desktop = global_desktop::global_desktop_status(app.state());
    let ergonomics_enabled = app
        .try_state::<ergonomics::Runtime>()
        .and_then(|runtime| ergonomics::quick_controls_enabled(&runtime).ok())
        .unwrap_or(false);
    #[cfg(target_os = "macos")]
    let (speech_to_text, meeting_recorder, speech_to_text_shortcut) = {
        let runtime = app.state::<DictationRuntime>();
        let state = runtime
            .0
            .lock()
            .map_err(|_| "Speech tool status is unavailable".to_string())?;
        (
            state.hotkey_state == HotkeyState::Ready,
            state.meeting_recording,
            speech_to_text_shortcut_label(state.hotkey_key, state.custom_hotkey.as_ref()),
        )
    };
    #[cfg(not(target_os = "macos"))]
    let (speech_to_text, meeting_recorder, speech_to_text_shortcut) = (false, false, None);
    let menu = menu_stats::status(app);
    Ok(QuickControlsSnapshot {
        speech_coach: coach.settings.enabled && !coach.settings.paused,
        listen_in: coach.settings.enabled
            && !coach.settings.paused
            && speech_coach::listen_in_active(&app.state::<speech_coach::CoachRuntime>()),
        speech_to_text,
        window_manager: desktop.settings.windows_enabled,
        ergonomics: ergonomics_enabled,
        meeting_recorder,
        clipboard_history: global_clipboard::history_enabled(app),
        menu_cpu: menu.cpu,
        menu_ram: menu.ram,
        menu_storage: menu.storage,
        menu_network: menu.network,
        menu_gpu: menu.gpu,
        menu_temperature: menu.temperature,
        menu_battery: menu.battery,
        menu_bluetooth: menu.bluetooth,
        desktops: desktops::enabled(app),
        desktops_current: desktops::current_name(app),
        has_battery: has_internal_battery(),
        hud_position: coach.settings.placement,
        speech_to_text_shortcut,
        paused_until: quick_pause::paused_until(),
    })
}

/// The speech-to-text key as Quick controls names it: a custom shortcut's own label, otherwise the key's name.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn speech_to_text_shortcut_label(
    key: DictationHotkeyKey,
    custom: Option<&DictationCustomHotkey>,
) -> Option<String> {
    match (key, custom) {
        (DictationHotkeyKey::Custom, Some(binding)) if !binding.label.trim().is_empty() => {
            Some(binding.label.chars().take(40).collect())
        }
        (DictationHotkeyKey::Custom, _) => None,
        (key, _) => Some(key.display_name().to_string()),
    }
}

/// Starts a microphone meeting recording, or stops the one in progress. Used by the launcher.
#[cfg(target_os = "macos")]
pub(crate) fn toggle_meeting_recording(app: &tauri::AppHandle) -> Result<bool, String> {
    let recording = app
        .state::<DictationRuntime>()
        .0
        .lock()
        .map_err(|_| "Meeting recording is unavailable".to_string())?
        .meeting_recording;
    if recording {
        dictation_meeting_record_stop(app.clone(), app.state())?;
        Ok(false)
    } else {
        start_meeting_recording_natively(app)?;
        Ok(true)
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn toggle_meeting_recording(_app: &tauri::AppHandle) -> Result<bool, String> {
    Err("Meeting recording is available in the macOS desktop app".into())
}

#[tauri::command]
async fn quick_controls_status(app: tauri::AppHandle) -> Result<QuickControlsSnapshot, String> {
    quick_controls_snapshot(&app)
}

#[tauri::command]
async fn quick_controls_set_tool(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    tool: String,
    enabled: bool,
) -> Result<QuickControlsSnapshot, String> {
    match tool.as_str() {
        "speechCoach" => {
            speech_coach::speech_coach_set_enabled(app.clone(), app.state(), enabled)?;
            if !enabled {
                coach_workspace::close_window(&app);
            }
        }
        "listenIn" => {
            if enabled {
                let status = speech_coach::speech_coach_status(app.state())?;
                if !status.settings.enabled || status.settings.paused {
                    speech_coach::speech_coach_set_enabled(app.clone(), app.state(), true)?;
                }
                let status = speech_coach::speech_coach_status(app.state())?;
                let settings = listen_in_practice_settings(status.settings);
                speech_coach::speech_coach_configure(app.state(), settings)?;
                #[cfg(target_os = "macos")]
                register_speech_model(&app)?;
                speech_coach::speech_coach_set_listen_in(&app.state(), true)?;
                coach_workspace::open_window(&app)?;
            } else {
                speech_coach::speech_coach_set_listen_in(&app.state(), false)?;
                coach_workspace::close_window(&app);
            }
        }
        "speechToText" => {
            #[cfg(target_os = "macos")]
            if enabled {
                dictation_hotkey_enable(app.clone(), app.state())?;
            }
            #[cfg(target_os = "macos")]
            if !enabled {
                dictation_hotkey_disable(app.clone(), app.state())?;
            }
            #[cfg(not(target_os = "macos"))]
            return Err("Local speech to text is available in the macOS desktop app".into());
        }
        "windowManager" => {
            let status = global_desktop::global_desktop_status(app.state());
            let mut settings = status.settings;
            settings.windows_enabled = enabled;
            global_desktop::global_desktop_configure(app.state(), settings)?;
        }
        "ergonomics" => {
            let runtime = app
                .try_state::<ergonomics::Runtime>()
                .ok_or("Ergonomics is unavailable in this build")?;
            ergonomics::ergonomics_quick_controls_set_enabled(
                window,
                app.clone(),
                runtime,
                enabled,
            )
            .await?;
        }
        "meetingRecorder" => {
            #[cfg(target_os = "macos")]
            if enabled {
                start_meeting_recording_natively(&app)?;
            } else {
                dictation_meeting_record_stop(app.clone(), app.state())?;
            }
            #[cfg(not(target_os = "macos"))]
            return Err("Meeting Recorder is available in the macOS desktop app".into());
        }
        "clipboardHistory" => global_clipboard::set_history_enabled(&app, enabled)?,
        "menuCpu" | "menuRam" | "menuStorage" | "menuNetwork" | "menuGpu" | "menuTemperature"
        | "menuBattery" | "menuBluetooth" => {
            menu_stats::set_stat(&app, &tool, enabled)?;
        }
        "desktops" => desktops::set_enabled(&app, enabled)?,
        _ => return Err("Choose a supported OfficeKit tool".into()),
    }
    quick_controls_snapshot(&app)
}

#[tauri::command]
fn quick_controls_set_hud_position(
    app: tauri::AppHandle,
    placement: speech_coach::CoachPlacement,
) -> Result<QuickControlsSnapshot, String> {
    let status = speech_coach::speech_coach_status(app.state())?;
    let mut settings = status.settings;
    settings.placement = placement;
    speech_coach::speech_coach_configure(app.state(), settings)?;
    quick_controls_snapshot(&app)
}

/// The Quick controls switches that "Disable all" turns off, in order. Desktops is one of them (owner
/// decision 2), and a test pins that it stays in the list.
pub(crate) const DISABLE_ALL_TOOLS: [&str; 6] = [
    "speechCoach",
    "speechToText",
    "windowManager",
    "clipboardHistory",
    "ergonomics",
    "desktops",
];

#[tauri::command]
async fn quick_controls_disable_all(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<QuickControlsSnapshot, String> {
    let mut failures = Vec::new();
    #[cfg(target_os = "macos")]
    {
        let recording = app
            .state::<DictationRuntime>()
            .0
            .lock()
            .ok()
            .is_some_and(|state| state.meeting_recording);
        if recording {
            if let Err(error) = dictation_meeting_record_stop(app.clone(), app.state()) {
                failures.push(format!("Meeting Recorder: {error}"));
            }
        }
    }
    for tool in DISABLE_ALL_TOOLS {
        if let Err(error) =
            quick_controls_set_tool(window.clone(), app.clone(), tool.into(), false).await
        {
            failures.push(format!("{tool}: {error}"));
        }
    }
    if let Err(error) = menu_stats::disable_all(&app) {
        failures.push(format!("menu bar stats: {error}"));
    }
    if failures.is_empty() {
        quick_controls_snapshot(&app)
    } else {
        Err(failures.join("; "))
    }
}

/// The switches that are on now, by Quick controls name, so a pause knows what to turn back on.
fn quick_controls_on(snapshot: &QuickControlsSnapshot) -> Vec<String> {
    quick_pause::tools_to_restore(&[
        ("speechCoach", snapshot.speech_coach),
        ("speechToText", snapshot.speech_to_text),
        ("windowManager", snapshot.window_manager),
        ("clipboardHistory", snapshot.clipboard_history),
        ("ergonomics", snapshot.ergonomics),
        ("desktops", snapshot.desktops),
        ("menuCpu", snapshot.menu_cpu),
        ("menuRam", snapshot.menu_ram),
        ("menuStorage", snapshot.menu_storage),
        ("menuNetwork", snapshot.menu_network),
        ("menuGpu", snapshot.menu_gpu),
        ("menuTemperature", snapshot.menu_temperature),
        ("menuBattery", snapshot.menu_battery),
        ("menuBluetooth", snapshot.menu_bluetooth),
    ])
}

/// Turns the paused tools back on through the Quick controls window, the only one allowed to change them.
/// A tool that cannot come back (its access was withdrawn meanwhile) stays off; the rest still return.
async fn quick_controls_restore(app: tauri::AppHandle, tools: Vec<String>) {
    let Some(window) = app.get_webview_window("quick-controls") else {
        return;
    };
    for tool in tools {
        if quick_controls_set_tool(window.clone(), app.clone(), tool.clone(), true)
            .await
            .is_err()
        {
            eprintln!("Quick controls could not turn {tool} back on after the pause");
        }
    }
}

/// "Pause all for 1 hour": turns everything off like Disable all, then turns back on what was on after an hour.
#[tauri::command]
async fn quick_controls_pause_all(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<QuickControlsSnapshot, String> {
    let before = quick_controls_snapshot(&app)?;
    let generation = quick_pause::begin(quick_pause::now_ms(), quick_controls_on(&before));
    let result = quick_controls_disable_all(window, app.clone()).await;
    let timer_app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(quick_pause::PAUSE_DURATION);
        if let Some(tools) = quick_pause::finish(Some(generation)) {
            tauri::async_runtime::spawn(quick_controls_restore(timer_app, tools));
        }
    });
    result
}

/// Ends a pause early and turns the paused tools back on now.
#[tauri::command]
async fn quick_controls_resume_all(app: tauri::AppHandle) -> Result<QuickControlsSnapshot, String> {
    if let Some(tools) = quick_pause::finish(None) {
        quick_controls_restore(app.clone(), tools).await;
    }
    quick_controls_snapshot(&app)
}

/// "All settings ↗": shows the main window on its Settings page.
#[tauri::command]
fn quick_controls_open_settings(app: tauri::AppHandle) -> Result<(), String> {
    show_main_window(&app);
    workspace_native::hide_quick_controls(&app);
    app.emit("quick-access", serde_json::json!({"action": "settings"}))
        .map_err(|_| "Settings could not be opened".to_string())
}

/// Opens Settings at one row, for example Window Manager's shortcuts, from a Quick controls "Shortcuts" link.
/// The setting id is checked first; the page then finds that row in its settings index.
#[tauri::command]
fn quick_controls_open_setting(app: tauri::AppHandle, setting_id: String) -> Result<(), String> {
    if !valid_setting_id(&setting_id) {
        return Err("That setting is not available.".to_string());
    }
    show_main_window(&app);
    workspace_native::hide_quick_controls(&app);
    app.emit(
        "launcher-open-setting",
        serde_json::json!({ "settingId": setting_id }),
    )
    .map_err(|_| "Settings could not be opened".to_string())
}

/// Installs the verified update and restarts. Only the verified installer from the download state is used; the
/// webview never supplies a path. If this folder cannot be written, the error says so and the caller offers the
/// installer instead.
#[tauri::command]
fn update_install_and_restart(
    app: tauri::AppHandle,
    state: State<'_, update_download::UpdateDownloadState>,
    fallback: bool,
) -> Result<(), String> {
    let image = state
        .ready_path()
        .ok_or_else(|| "There is no verified update to install.".to_string())?;
    if fallback {
        // The person chose to install by hand: open the verified image, then quit so the copy can be replaced.
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("/usr/bin/open")
                .arg(&image)
                .spawn()
                .map_err(|_| "The installer could not be opened.".to_string())?;
        }
        app.exit(0);
        return Ok(());
    }
    let exe =
        std::env::current_exe().map_err(|_| "OfficeKit could not find itself.".to_string())?;
    let current_app = update_install::bundle_from_exe(&exe)
        .ok_or_else(|| "OfficeKit is not running from an app bundle.".to_string())?;
    // Checked here, before anything starts, so the dialog can offer the installer instead.
    if !update_install::can_replace_in_place(&current_app) {
        return Err(update_install::InstallError::NotWritable
            .message()
            .to_string());
    }
    let note_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "OfficeKit could not prepare the update.".to_string())?;
    let work_dir = std::env::temp_dir().join(format!("officekit-install-{}", std::process::id()));
    std::fs::create_dir_all(&work_dir)
        .map_err(|_| "OfficeKit could not prepare the update.".to_string())?;
    let (image, version) = state
        .begin_install()
        .ok_or_else(|| "There is no verified update to install.".to_string())?;
    // The steps run on their own thread and report through the download status the dialog polls
    // (approved mock `update-install-progress`, 2026-12-16). OfficeKit quits only once the new copy is ready.
    let handle = app.clone();
    std::thread::spawn(move || {
        let state = handle.state::<update_download::UpdateDownloadState>();
        let note = update_install::InstallNote {
            from: env!("CARGO_PKG_VERSION").to_string(),
            to: version.clone(),
        };
        let result = update_install::prepare_and_start(
            &image,
            &current_app,
            &work_dir,
            std::process::id(),
            |step, copied, total| {
                if step == update_download::InstallStep::Reopening {
                    // Written before the helper starts, so the reopened app can say how it went.
                    let _ = update_install::write_note(&note_dir, &note);
                }
                state.install_progress(&version, step, copied, total)
            },
        );
        match result {
            Ok(()) => {
                // Long enough for the dialog to show "Reopening OfficeKit…" before the window goes.
                std::thread::sleep(std::time::Duration::from_millis(1200));
                handle.exit(0);
            }
            Err((step, error)) => {
                update_install::remove_note(&note_dir);
                state.install_failed(&version, step, error.note(), error.message());
            }
        }
    });
    Ok(())
}

/// After a restart: whether the last Install and restart put this version in place. Read once.
#[tauri::command]
fn update_install_outcome(app: tauri::AppHandle) -> Option<update_install::InstallOutcome> {
    let dir = app.path().app_data_dir().ok()?;
    update_install::take_outcome(&dir, env!("CARGO_PKG_VERSION"))
}

/// Opens the main window's What's new list from the Quick controls update row.
#[tauri::command]
fn quick_controls_open_whats_new(app: tauri::AppHandle) -> Result<(), String> {
    show_main_window(&app);
    workspace_native::hide_quick_controls(&app);
    app.emit("release-feed-open", serde_json::json!({}))
        .map_err(|_| "What's new could not be opened".to_string())
}

/// "Quit OfficeKit" in Quick controls: the same question as the app menu's Quit when something is unsaved.
#[tauri::command]
fn quick_controls_quit(app: tauri::AppHandle) {
    workspace_native::hide_quick_controls(&app);
    quit_guard::request(&app);
}

/// This build's version, so What's new can show only the versions newer than it.
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// The What's new feed as text. The webview checks its shape before it shows anything.
#[tauri::command]
async fn release_feed_fetch() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(release_feed::fetch_feed)
        .await
        .map_err(|_| "What's new could not be loaded.".to_string())?
        .map_err(|error| error.message().to_string())
}

/// Setting ids are short lowercase words joined by dots or dashes, such as "windows.layouts".
fn valid_setting_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'.' || byte == b'-'
        })
}

#[cfg(test)]
mod quick_controls_setting_tests {
    use super::valid_setting_id;

    #[test]
    fn accepts_settings_index_ids() {
        assert!(valid_setting_id("windows.layouts"));
        assert!(valid_setting_id("general.crash-restart"));
    }

    #[test]
    fn rejects_empty_long_and_unsafe_ids() {
        assert!(!valid_setting_id(""));
        assert!(!valid_setting_id(&"a".repeat(81)));
        assert!(!valid_setting_id("windows layouts"));
        assert!(!valid_setting_id("../etc/passwd"));
        assert!(!valid_setting_id("Windows.Layouts"));
        assert!(!valid_setting_id("<script>"));
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_paste_text(text: String) -> Result<(), String> {
    validate_paste_text(&text).map_err(|error| match error {
        crate::dictation::PasteTextError::Empty => {
            "There is no transcript text to paste".to_string()
        }
        crate::dictation::PasteTextError::TooLong => {
            "Transcript text exceeds the paste limit".to_string()
        }
        crate::dictation::PasteTextError::ContainsNull => {
            "Transcript contains unsupported characters".to_string()
        }
    })?;
    match paste_native_error_from_code(unsafe {
        officekit_dictation_paste_text(text.as_ptr(), text.len() as u64)
    }) {
        None => Ok(()),
        Some(PasteNativeError::PermissionRequired) => {
            Err("Allow App control before pasting into the focused app".into())
        }
        Some(PasteNativeError::Unavailable) => {
            Err("Text could not be pasted into the focused app".into())
        }
    }
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_paste_text(_text: String) -> Result<(), String> {
    Err("Local dictation paste-back is unavailable on this platform".into())
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn dictation_cleanup_and_paste(
    text: String,
    audio_duration_seconds: f64,
    dictionary: BTreeMap<String, String>,
    capture_generation: Option<u64>,
    mode: Option<String>,
    language: Option<String>,
    words: Option<Vec<String>>,
    fix_grammar: Option<bool>,
    app_modes: Option<BTreeMap<String, dictation_quality::AppMode>>,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationTranscript, String> {
    let fix_grammar = fix_grammar.unwrap_or(false);
    let app_modes = app_modes.unwrap_or_default();
    dictation_quality::validate_app_modes(&app_modes)
        .map_err(|_| "The per-app settings are invalid".to_string())?;
    let words = dictation_quality::validate_vocabulary_terms(&words.unwrap_or_default())
        .map_err(|_| "The personal word list is invalid".to_string())?;
    let smart = match mode.as_deref() {
        None | Some("rules") => false,
        Some("smart") => true,
        Some(_) => return Err("Choose a supported cleanup mode".into()),
    };
    let language = language
        .as_deref()
        .and_then(dictation_quality::validate_language_hint);
    // Context is consumed by exactly one cleanup and is dropped even when unused.
    let (focus_context, llm_polish) = runtime
        .0
        .lock()
        .ok()
        .map(|current| (current.take_focus_context(), current.llm_polish))
        .unwrap_or((None, false));
    // The focused app (only known when "Use the app you are typing in" is on) may carry its own
    // cleanup choices; everything else follows the global switches.
    let (smart, fix_grammar) =
        dictation_quality::resolve_app_mode(&app_modes, focus_context.as_ref(), smart, fix_grammar);
    let focused_app = dictation_quality::focused_app_label(focus_context.as_ref())
        .map(|(name, bundle_id)| DictationFocusedApp { name, bundle_id });
    let result = tauri::async_runtime::spawn_blocking(move || {
        if let Some(generation) = capture_generation {
            if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
                return Err("Dictation cancelled".into());
            }
        }
        validate_transcript(&text, audio_duration_seconds)
            .map_err(|_| "The local transcript is invalid".to_string())?;
        validate_dictionary(&dictionary)
            .map_err(|_| "The personal dictionary is invalid".to_string())?;
        let outcome =
            cleanup_dictation_text(&text, &dictionary, smart, language.as_deref(), &words)?;
        let rules_text = outcome.text;
        // Harper's clear grammar fixes, only when asked. Anything the person keeps in their
        // dictionary or word list is never changed.
        let (grammar_text, grammar_fixes) = if fix_grammar {
            let protected: Vec<String> = dictionary
                .values()
                .cloned()
                .chain(words.iter().cloned())
                .collect();
            let (fixed, applied) = coach_grammar::fix_text(&rules_text, &protected);
            (Some(fixed), applied)
        } else {
            (None, Vec::new())
        };
        let before_polish = grammar_text.clone().unwrap_or_else(|| rules_text.clone());
        // The model only ever sees the rules and grammar result, and any guard failure keeps it.
        let (cleaned_text, polished) = if smart && llm_polish {
            match polish_with_system_model(&before_polish) {
                Ok(polished) => (polished, true),
                Err(_) => (before_polish.clone(), false),
            }
        } else {
            (before_polish.clone(), false)
        };
        let steps = DictationSteps {
            after_smart: outcome.after_smart,
            dictionary_changes: outcome.dictionary_changes,
            rules_text,
            grammar_text,
            grammar_fixes,
            polished,
        };
        validate_transcript(&cleaned_text, audio_duration_seconds)
            .map_err(|_| "Local transcript cleanup returned an invalid result".to_string())?;
        if let Some(generation) = capture_generation {
            if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
                return Err("Dictation cancelled".into());
            }
        }
        let paste_code = unsafe {
            officekit_dictation_paste_session(
                cleaned_text.as_ptr(),
                cleaned_text.len() as u64,
                capture_generation.unwrap_or(0),
            )
        };
        let delivery_status = if paste_code == 4 {
            "target-changed-clipboard-retained"
        } else {
            match paste_native_error_from_code(paste_code) {
                None => "paste-requested-clipboard-retained",
                Some(PasteNativeError::PermissionRequired) => {
                    "permission-required-transcript-retained"
                }
                Some(PasteNativeError::Unavailable) => "paste-failed-transcript-retained",
            }
        };
        Ok(DictationTranscript {
            text: cleaned_text,
            translated_text: None,
            audio_duration_seconds,
            capture_generation,
            delivery_status: Some(delivery_status),
            capture: None,
            speech_coach_metrics: None,
            steps: Some(steps),
            model: None,
            raw_audio_expires_at: None,
            pieces: None,
            app: focused_app,
        })
    })
    .await
    .map_err(|_| "Dictation cleanup is unavailable".to_string())?;
    if let Some(generation) = capture_generation {
        unsafe { officekit_dictation_overlay_finish(generation) };
    }
    result
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_cleanup_and_paste(
    _text: String,
    _audio_duration_seconds: f64,
    _dictionary: BTreeMap<String, String>,
    _capture_generation: Option<u64>,
    _mode: Option<String>,
    _language: Option<String>,
    _words: Option<Vec<String>>,
    _fix_grammar: Option<bool>,
    _app_modes: Option<BTreeMap<String, dictation_quality::AppMode>>,
) -> Result<DictationTranscript, String> {
    Err("Local dictation cleanup and paste-back are unavailable on this platform".into())
}

#[cfg(target_os = "macos")]
fn run_dictation_hotkey_monitor(app: tauri::AppHandle) {
    let mut previous_pressed = false;
    // The capture whose microphone has not delivered sound yet: (overlay generation, start).
    let mut mic_watch: Option<(u64, Instant)> = None;
    loop {
        thread::sleep(Duration::from_millis(12));
        let Some(runtime) = app.try_state::<DictationRuntime>() else {
            break;
        };
        let current_state = match runtime.0.lock() {
            Ok(current) => current.hotkey_state,
            Err(_) => break,
        };
        if current_state == HotkeyState::Disabled {
            break;
        }
        let pressed = unsafe { officekit_dictation_hotkey_key_pressed() } != 0;
        if current_state == HotkeyState::Recording
            && unsafe {
                officekit_dictation_overlay_valid(officekit_dictation_overlay_generation())
            } == 0
        {
            unsafe {
                officekit_dictation_stop_capture();
                officekit_dictation_clear_samples();
            }
            if let Ok(mut current) = runtime.0.lock() {
                current.set_capture_active(false);
                current.clear_session_text();
                current.hotkey_state = HotkeyState::Ready;
                let _ = app.emit("dictation-hotkey-state", hotkey_status(&current));
            }
            let _ = app.emit(
                "dictation-error",
                "Dictation cancelled; no text was pasted.",
            );
            previous_pressed = pressed;
            continue;
        }
        // A held key whose microphone gave no real sound in time is reported now, not on release.
        if let Some((generation, started)) = mic_watch {
            if current_state != HotkeyState::Recording {
                mic_watch = None;
            } else if started.elapsed() >= MIC_START_TIMEOUT {
                mic_watch = None;
                let abandoned = runtime.0.lock().ok().and_then(|mut current| {
                    let failure = end_capture_if_microphone_silent(
                        &mut current,
                        generation,
                        CaptureOwner::HeldKey,
                    )?;
                    Some((failure, hotkey_status(&current)))
                });
                if let Some(((failure, history), status)) = abandoned {
                    report_silent_microphone(&app, generation, failure, history);
                    let _ = app.emit("dictation-hotkey-state", status);
                    previous_pressed = pressed;
                    continue;
                }
            }
        }
        if pressed == previous_pressed {
            continue;
        }
        previous_pressed = pressed;
        let event = if pressed {
            HotkeyEvent::KeyDown
        } else {
            HotkeyEvent::KeyUp
        };
        let transition = transition_hotkey(current_state, event);
        if transition.state == current_state {
            continue;
        }
        if let Ok(mut current) = runtime.0.lock() {
            current.hotkey_state = transition.state;
        } else {
            continue;
        }

        match transition.action {
            HotkeyAction::StartCapture => {
                let generation = unsafe { officekit_dictation_overlay_begin() };
                let result = runtime
                    .0
                    .lock()
                    .map_err(|_| "Dictation capture is unavailable".to_string())
                    .and_then(|mut current| start_capture_locked(&mut current));
                if let Err(error) = result {
                    // The failure is shown on the overlay the user is looking at, not as an app error.
                    let text = overlay_failure_text(&error);
                    unsafe {
                        officekit_dictation_overlay_fail(
                            text.as_ptr(),
                            text.len() as u64,
                            generation,
                        )
                    };
                    if let Ok(mut current) = runtime.0.lock() {
                        if current.hotkey_state == HotkeyState::Recording {
                            current.hotkey_state = transition_hotkey(
                                HotkeyState::Recording,
                                HotkeyEvent::CaptureFailed,
                            )
                            .state;
                        }
                    }
                } else {
                    mic_watch = Some((generation, Instant::now()));
                    let preview_app = app.clone();
                    let _ = thread::Builder::new()
                        .name("officekit-dictation-preview".into())
                        .spawn(move || run_dictation_preview(preview_app, generation));
                }
            }
            HotkeyAction::StopAndTranscribe => {
                let generation = unsafe { officekit_dictation_overlay_generation() };
                if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
                    unsafe {
                        officekit_dictation_stop_capture();
                        officekit_dictation_clear_samples();
                    }
                    if let Ok(mut current) = runtime.0.lock() {
                        current.set_capture_active(false);
                        current.clear_session_text();
                        current.hotkey_state = HotkeyState::Ready;
                    }
                    continue;
                }
                unsafe { officekit_dictation_overlay_processing(generation) };
                let result = runtime
                    .0
                    .lock()
                    .map_err(|_| "Dictation capture is unavailable".to_string())
                    .and_then(|mut current| stop_capture_locked(&mut current));
                if let Ok(mut current) = runtime.0.lock() {
                    if current.hotkey_state == HotkeyState::Processing {
                        current.hotkey_state = transition_hotkey(
                            HotkeyState::Processing,
                            HotkeyEvent::TranscriptionFinished,
                        )
                        .state;
                    }
                }
                match result {
                    Ok(mut transcript) => {
                        if unsafe { officekit_dictation_overlay_valid(generation) } == 0 {
                            continue;
                        }
                        unsafe {
                            officekit_dictation_overlay_transcript(
                                transcript.text.as_ptr(),
                                transcript.text.len() as u64,
                                generation,
                            )
                        };
                        // A short dictation may stop before any sentence was committed live, so the
                        // finished text still reaches the private Live Workspace for Speech Coach.
                        if speech_coach::attach_on_dictation() && !transcript.text.trim().is_empty()
                        {
                            coach_workspace::open_for_dictation(&app, generation);
                            if let Some(workspace) =
                                app.try_state::<coach_workspace::CoachWorkspaceRuntime>()
                            {
                                // The last sentence has no one left to finish it, so it is closed for checking.
                                let mut finished = transcript.text.trim().to_string();
                                if !finished.ends_with(['.', '?', '!']) {
                                    finished.push('.');
                                }
                                if workspace.record_transcript(generation, &finished, None) {
                                    pump_coach_workspace_checks(&app);
                                }
                            }
                        }
                        transcript.capture_generation = Some(generation);
                        let _ = app.emit("dictation-transcript", transcript);
                    }
                    Err(error) => {
                        // Say why on the overlay the person is looking at; the app window is usually closed.
                        let input_name = default_input_name();
                        let (overlay_text, failure) = runtime
                            .0
                            .lock()
                            .ok()
                            .map(|mut current| {
                                stop_failure_report(&mut current, &error, input_name.as_deref())
                            })
                            .map_or_else(
                                || {
                                    (
                                        overlay_stop_failure_text(
                                            &error,
                                            false,
                                            input_name.as_deref(),
                                        ),
                                        None,
                                    )
                                },
                                |(text, failure)| (text, Some(failure)),
                            );
                        match overlay_text {
                            Some(text) => unsafe {
                                officekit_dictation_overlay_fail(
                                    text.as_ptr(),
                                    text.len() as u64,
                                    generation,
                                )
                            },
                            None => unsafe { officekit_dictation_overlay_finish(generation) },
                        }
                        if let Some(failure) = failure {
                            let _ = app.emit("dictation-attempt-failed", failure);
                        }
                        let _ = app.emit("dictation-error", error);
                    }
                }
            }
            HotkeyAction::None
            | HotkeyAction::StopCaptureAndMonitor
            | HotkeyAction::StopMonitor => {}
        }
        let status = runtime.0.lock().map(|current| hotkey_status(&current));
        if let Ok(status) = status {
            let _ = app.emit("dictation-hotkey-state", status);
        }
    }
    unsafe { officekit_dictation_stop_hotkey_monitor() };
}

impl DictationRuntime {
    fn new(model_directory: Option<&std::path::Path>, apple_silicon: bool) -> Self {
        let model = DictationModel::ParakeetV3;
        let model_state = if !apple_silicon {
            ModelState::Unsupported
        } else if model_directory
            .is_some_and(|path| model_files_present_for(path, DictationModel::ParakeetV3))
        {
            ModelState::Installed
        } else {
            ModelState::NotInstalled
        };
        Self(Mutex::new(DictationRuntimeState {
            model,
            model_state,
            model_progress: None,
            translate_to_english: false,
            spoken_language: None,
            vocabulary_terms: Vec::new(),
            context_options: dictation_quality::ContextOptions::default(),
            focus_context: Arc::new(Mutex::new(None)),
            streaming_commit: true,
            raw_audio_directory: None,
            llm_polish: false,
            last_failure_capture: None,
            commit_state: Arc::new(Mutex::new(dictation_quality::CommitState::default())),
            #[cfg(target_os = "macos")]
            capture_active: false,
            #[cfg(target_os = "macos")]
            capture_mode_epoch: 0,
            #[cfg(target_os = "macos")]
            tray_capture_generation: None,
            #[cfg(target_os = "macos")]
            hotkey_state: HotkeyState::Disabled,
            hotkey_key: DictationHotkeyKey::default(),
            custom_hotkey: None,
            #[cfg(target_os = "macos")]
            engine: None,
            #[cfg(target_os = "macos")]
            meeting_recording: false,
            #[cfg(target_os = "macos")]
            meeting_stop_tx: None,
        }))
    }
}

/// What TinyASR says until a spoken language is chosen: without one there is no pack to download.
const CHOOSE_LANGUAGE: &str =
    "Choose a spoken language in Settings › Dictation. TinyASR downloads only that language's pack.";

/// The status of the model in use. TinyASR without a language says what is missing.
fn current_model_status(current: &DictationRuntimeState) -> DictationModelStatus {
    let mut status = dictation_status_for(current.model_state, current.model);
    if current.model == DictationModel::TinyAsr
        && current.model_state == ModelState::NotInstalled
        && current.spoken_language.is_none()
    {
        status.message = CHOOSE_LANGUAGE.into();
    }
    status.progress = current.model_progress.clone();
    status
}

/// Whether the model in use can run on this Mac, and whether its files are here.
#[cfg(target_os = "macos")]
fn selected_model_state(
    model: DictationModel,
    spoken_language: Option<&str>,
    home: Option<&std::path::Path>,
) -> ModelState {
    if !cfg!(target_arch = "aarch64")
        || (model == DictationModel::Qwen3Asr && !qwen3_supported_on_current_os())
    {
        return ModelState::Unsupported;
    }
    let installed = home
        .and_then(|home| model.files_directory(home, spoken_language))
        .is_some_and(|directory| model_files_present_for(&directory, model));
    if installed {
        ModelState::Installed
    } else {
        ModelState::NotInstalled
    }
}

fn dictation_status_for(state: ModelState, model: DictationModel) -> DictationModelStatus {
    let message = match state {
        ModelState::Unsupported if model == DictationModel::Qwen3Asr => {
            "Qwen3 ASR requires an Apple silicon Mac running macOS 15 or later.".to_string()
        }
        ModelState::Unsupported => {
            format!("{} requires an Apple silicon Mac.", model.display_name())
        }
        ModelState::NotInstalled => format!(
            "Download {} once to use it offline. Audio stays on this Mac.",
            model.display_name()
        ),
        ModelState::Installed => format!(
            "{} is stored locally and ready to prepare.",
            model.display_name()
        ),
        ModelState::Preparing => format!(
            "Downloading or preparing {} locally. This may take a few minutes.",
            model.display_name()
        ),
        ModelState::Ready => format!(
            "{} is ready. Speech is processed on this Mac.",
            model.display_name()
        ),
        ModelState::Failed => {
            "Model setup failed. Check your connection and try again.".to_string()
        }
    };
    DictationModelStatus {
        model_id: model.id(),
        model: model.display_name(),
        language_support: model.supported_languages(),
        state,
        message,
        progress: None,
    }
}

#[cfg(target_os = "macos")]
fn update_dictation_model_progress(
    app: &tauri::AppHandle,
    model: DictationModel,
    progress: DictationModelProgress,
) {
    if let Some(runtime) = app.try_state::<DictationRuntime>() {
        if let Ok(mut current) = runtime.0.lock() {
            if current.model == model && current.model_state == ModelState::Preparing {
                current.model_progress = Some(progress);
            }
        }
    }
}

#[cfg(target_os = "macos")]
struct FluidModelProgressContext {
    app: tauri::AppHandle,
    model: DictationModel,
}

#[cfg(target_os = "macos")]
unsafe extern "C" fn fluid_model_progress_callback(
    fraction: f64,
    phase_code: i32,
    completed_files: i32,
    total_files: i32,
    context: *mut std::ffi::c_void,
) {
    if context.is_null() || !fraction.is_finite() {
        return;
    }
    let context = unsafe { &*(context as *const FluidModelProgressContext) };
    let phase = match phase_code {
        0 => "checking",
        1 => "downloading",
        2 => "loading",
        _ => "preparing",
    };
    update_dictation_model_progress(
        &context.app,
        context.model,
        DictationModelProgress {
            phase,
            fraction: Some(fraction.clamp(0.0, 1.0)),
            bytes_downloaded: None,
            bytes_total: None,
            completed_files: (total_files > 0).then_some(completed_files.max(0) as u32),
            total_files: (total_files > 0).then_some(total_files as u32),
        },
    );
}

#[cfg(target_os = "macos")]
fn qwen3_supported_on_current_os() -> bool {
    std::process::Command::new("/usr/bin/sw_vers")
        .args(["-productVersion"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .and_then(|version| version.trim().split('.').next()?.parse::<u32>().ok())
        .is_some_and(|major| major >= 15)
}

#[cfg(target_os = "macos")]
fn ensure_whisper_model_file(
    model: DictationModel,
    app: &tauri::AppHandle,
) -> Result<std::path::PathBuf, String> {
    use std::io::Read as _;
    let filename = model
        .whisper_filename()
        .ok_or_else(|| "Choose a supported Whisper model".to_string())?;
    let expected_bytes = model
        .whisper_file_size()
        .ok_or_else(|| "The selected model has no expected size".to_string())?;
    let expected_sha256 = model
        .whisper_sha256()
        .ok_or_else(|| "The selected model has no integrity checksum".to_string())?;
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "The local model folder is unavailable".to_string())?;
    let directory = model_cache_directory(&home, model);
    std::fs::create_dir_all(&directory)
        .map_err(|_| "Could not create the local model folder".to_string())?;
    let cache_root = home.join("Library/Application Support/OfficeKit/Models");
    if !path_is_safe_model_child(&cache_root, &directory) {
        return Err("The local model folder is not safe to use".to_string());
    }
    let metadata = std::fs::symlink_metadata(&directory)
        .map_err(|_| "Could not verify the local model folder".to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err("The local model folder is not safe to use".to_string());
    }
    cleanup_incomplete_whisper_downloads(&directory, filename);
    let model_path = directory.join(filename);
    if model_files_present_for(&directory, model) {
        if sha256_file(&model_path).as_deref() == Ok(expected_sha256) {
            return Ok(model_path);
        }
        std::fs::remove_file(&model_path)
            .map_err(|_| "The cached Whisper model failed integrity verification".to_string())?;
    }
    match std::fs::symlink_metadata(&model_path) {
        Ok(existing) if existing.file_type().is_symlink() || !existing.is_file() => {
            return Err("An unsafe item blocks the local model path".to_string());
        }
        Ok(_) => std::fs::remove_file(&model_path)
            .map_err(|_| "Could not replace the incomplete local model".to_string())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("Could not verify the local model path".to_string()),
    }
    let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/{filename}");
    let response = ureq::get(&url).call().map_err(|_| {
        "Whisper model download failed. Check your connection and retry.".to_string()
    })?;
    if response
        .headers()
        .get("content-length")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
        .is_some_and(|length| length != expected_bytes)
    {
        return Err("The model download did not match its expected size".to_string());
    }
    let temporary = directory.join(format!(".{filename}.{}.part", Uuid::new_v4()));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|_| "Could not create a temporary model file".to_string())?;
    update_dictation_model_progress(
        app,
        model,
        DictationModelProgress {
            phase: "downloading",
            fraction: Some(0.0),
            bytes_downloaded: Some(0),
            bytes_total: Some(expected_bytes),
            completed_files: None,
            total_files: None,
        },
    );
    let mut reader = response.into_body().into_reader().take(expected_bytes + 1);
    let mut copied = 0_u64;
    let mut buffer = [0_u8; 1024 * 1024];
    loop {
        let count = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => count,
            Err(_) => {
                drop(file);
                let _ = std::fs::remove_file(&temporary);
                return Err("The Whisper model download was interrupted".to_string());
            }
        };
        if file.write_all(&buffer[..count]).is_err() {
            drop(file);
            let _ = std::fs::remove_file(&temporary);
            return Err("Could not save the downloaded Whisper model".to_string());
        }
        copied += count as u64;
        update_dictation_model_progress(
            app,
            model,
            DictationModelProgress {
                phase: "downloading",
                fraction: Some(
                    (copied.min(expected_bytes) as f64 / expected_bytes as f64).min(1.0),
                ),
                bytes_downloaded: Some(copied.min(expected_bytes)),
                bytes_total: Some(expected_bytes),
                completed_files: None,
                total_files: None,
            },
        );
    }
    if copied != expected_bytes {
        let _ = std::fs::remove_file(&temporary);
        return Err("The Whisper model download was incomplete".to_string());
    }
    if file.sync_all().is_err() {
        drop(file);
        let _ = std::fs::remove_file(&temporary);
        return Err("Could not save the Whisper model".to_string());
    }
    drop(file);
    update_dictation_model_progress(
        app,
        model,
        DictationModelProgress {
            phase: "verifying",
            fraction: Some(1.0),
            bytes_downloaded: Some(expected_bytes),
            bytes_total: Some(expected_bytes),
            completed_files: None,
            total_files: None,
        },
    );
    if sha256_file(&temporary).as_deref() != Ok(expected_sha256) {
        let _ = std::fs::remove_file(&temporary);
        return Err("The downloaded Whisper model failed integrity verification".to_string());
    }
    if std::fs::rename(&temporary, &model_path).is_err() {
        let _ = std::fs::remove_file(&temporary);
        return Err("Could not publish the local Whisper model".to_string());
    }
    Ok(model_path)
}

/// The folder that holds a model's folder, which no download or removal may leave.
#[cfg(target_os = "macos")]
fn model_cache_root(home: &std::path::Path, model: DictationModel) -> std::path::PathBuf {
    home.join(if model.in_officekit_folder() {
        "Library/Application Support/OfficeKit/Models"
    } else {
        "Library/Application Support/FluidAudio/Models"
    })
}

/// The files to download for a model: for TinyASR, those of the spoken language's pack.
#[cfg(target_os = "macos")]
fn pinned_files_for(
    model: DictationModel,
    spoken_language: Option<&str>,
) -> Option<&'static model_download::PinnedModel> {
    if model == DictationModel::TinyAsr {
        return tiny_asr::pack_for(spoken_language?).map(|pack| &pack.files);
    }
    model.pinned_files()
}

/// Downloads the files of a model that OfficeKit pins (Parakeet Unified, Qwen3) into its cache
/// folder, or finishes an earlier download: files already there with the right SHA-256 are
/// kept. Returns the folder once every file has its pinned size and hash.
#[cfg(target_os = "macos")]
fn ensure_pinned_model_files(
    model: DictationModel,
    spoken_language: Option<&str>,
    app: &tauri::AppHandle,
) -> Result<std::path::PathBuf, String> {
    let files = pinned_files_for(model, spoken_language)
        .ok_or_else(|| "The selected model has no pinned files".to_string())?;
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "The local model folder is unavailable".to_string())?;
    let directory = model
        .files_directory(&home, spoken_language)
        .ok_or_else(|| CHOOSE_LANGUAGE.to_string())?;
    let cache_root = model_cache_root(&home, model);
    install_pinned_files(&cache_root, &directory, files, &mut |progress| {
        update_dictation_model_progress(app, model, pinned_progress(progress));
    })?;
    update_dictation_model_progress(
        app,
        model,
        DictationModelProgress {
            phase: "loading",
            fraction: Some(1.0),
            bytes_downloaded: None,
            bytes_total: None,
            completed_files: None,
            total_files: None,
        },
    );
    Ok(directory)
}

#[cfg(target_os = "macos")]
/// Whether `model` can be told which language to expect. Whisper takes any listed language;
/// SenseVoice takes the five it was trained to be told; the other models take none.
fn spoken_language_allowed(model: DictationModel, language: Option<&str>) -> Result<(), String> {
    let Some(language) = language else {
        return Ok(());
    };
    if model == DictationModel::SenseVoiceSmall {
        return if dictation::SENSEVOICE_LANGUAGES.contains(&language) {
            Ok(())
        } else {
            Err(
                "SenseVoice takes Mandarin, Cantonese, English, Japanese or Korean, or Auto-detect"
                    .into(),
            )
        };
    }
    if model == DictationModel::Nemotron35Asr {
        return if dictation::nemotron_language(Some(language)) != "auto" {
            Ok(())
        } else {
            Err("Nemotron 3.5 does not take that language. Choose another, or Auto-detect".into())
        };
    }
    if model == DictationModel::TinyAsr {
        return if tiny_asr::pack_for(language).is_some() {
            Ok(())
        } else {
            Err("TinyASR does not have that language. Choose another".into())
        };
    }
    // The rest of the list is Whisper's; the other models take no hint.
    const WHISPER_LANGUAGES: &[&str] = &[
        "ar", "bn", "de", "en", "es", "fr", "gu", "hi", "id", "ja", "kn", "ko", "ml", "mr", "ms",
        "pt", "ru", "si", "ta", "te", "th", "ur", "zh",
    ];
    if model.whisper_variant().is_none() {
        return Err(
            "Spoken-language hints are available with Whisper, SenseVoice, Nemotron and TinyASR"
                .into(),
        );
    }
    if !WHISPER_LANGUAGES.contains(&language) {
        return Err("Choose a supported spoken language or Auto-detect".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn pinned_progress(progress: model_download::InstallProgress) -> DictationModelProgress {
    DictationModelProgress {
        phase: if progress.verifying {
            "verifying"
        } else {
            "downloading"
        },
        fraction: Some(if progress.bytes_total == 0 {
            0.0
        } else {
            (progress.bytes_done as f64 / progress.bytes_total as f64).clamp(0.0, 1.0)
        }),
        bytes_downloaded: Some(progress.bytes_done),
        bytes_total: Some(progress.bytes_total),
        completed_files: Some(progress.files_done),
        total_files: Some(progress.files_total),
    }
}

/// Creates `directory` under `cache_root` (never through a link) and installs the pinned files.
#[cfg(target_os = "macos")]
fn install_pinned_files(
    cache_root: &std::path::Path,
    directory: &std::path::Path,
    files: &model_download::PinnedModel,
    progress: &mut dyn FnMut(model_download::InstallProgress),
) -> Result<(), String> {
    if !path_is_safe_model_child(cache_root, directory) {
        return Err("The local model folder is not safe to use".to_string());
    }
    std::fs::create_dir_all(directory)
        .map_err(|_| "Could not create the local model folder".to_string())?;
    if !path_is_safe_model_child(cache_root, directory) {
        return Err("The local model folder is not safe to use".to_string());
    }
    model_download::install(
        directory,
        files,
        &mut model_download::fetch_over_https,
        progress,
    )
}

/// For the opt-in runtime checks: downloads a pinned speech model into the app's own cache
/// folder exactly as Settings does, and returns that folder. `progress` gets bytes done and
/// bytes in all.
#[cfg(target_os = "macos")]
pub fn install_pinned_speech_model(
    model_id: &str,
    spoken_language: Option<&str>,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<std::path::PathBuf, String> {
    let model = DictationModel::from_id(model_id)
        .ok_or_else(|| "Choose one of the supported local speech models".to_string())?;
    let files = pinned_files_for(model, spoken_language)
        .ok_or_else(|| "The selected model has no pinned files".to_string())?;
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "The local model folder is unavailable".to_string())?;
    let directory = model
        .files_directory(&home, spoken_language)
        .ok_or_else(|| CHOOSE_LANGUAGE.to_string())?;
    install_pinned_files(
        &model_cache_root(&home, model),
        &directory,
        files,
        &mut |state| progress(state.bytes_done, state.bytes_total),
    )?;
    Ok(directory)
}

#[cfg(target_os = "macos")]
fn cleanup_incomplete_whisper_downloads(directory: &std::path::Path, filename: &str) {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    let prefix = format!(".{filename}.");
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !name.starts_with(&prefix) || !name.ends_with(".part") {
            continue;
        }
        let path = entry.path();
        if std::fs::symlink_metadata(&path)
            .is_ok_and(|metadata| metadata.is_file() && !metadata.file_type().is_symlink())
        {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(target_os = "macos")]
fn sha256_file(path: &std::path::Path) -> Result<String, String> {
    use sha2::Digest as _;
    let mut file =
        std::fs::File::open(path).map_err(|_| "Could not verify the Whisper model".to_string())?;
    let mut hasher = sha2::Sha256::new();
    let mut buffer = [0_u8; 1024 * 1024];
    loop {
        let bytes = file
            .read(&mut buffer)
            .map_err(|_| "Could not verify the Whisper model".to_string())?;
        if bytes == 0 {
            break;
        }
        hasher.update(&buffer[..bytes]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

#[cfg(target_os = "macos")]
fn load_whisper_context(
    model: DictationModel,
    app: &tauri::AppHandle,
) -> Result<WhisperContext, String> {
    let path = ensure_whisper_model_file(model, app)?;
    update_dictation_model_progress(
        app,
        model,
        DictationModelProgress {
            phase: "loading",
            fraction: Some(1.0),
            bytes_downloaded: None,
            bytes_total: None,
            completed_files: None,
            total_files: None,
        },
    );
    WhisperContext::new_with_params(&path, WhisperContextParameters::default())
        .map_err(|_| "Could not load this Whisper model on this Mac".to_string())
}

#[tauri::command]
fn dictation_model_status(
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationModelStatus, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation model status is unavailable".to_string())?;
    #[cfg(target_os = "macos")]
    if current.model_state == ModelState::Installed {
        let resolved = current.engine.as_ref().and_then(|engine| {
            engine
                .try_lock()
                .ok()
                .map(|model| (model.is_loaded(), model.error().is_some()))
        });
        if let Some((loaded, failed)) = resolved {
            if loaded {
                current.model_state = ModelState::Ready;
            }
            if failed {
                current.model_state = ModelState::Failed;
            }
        }
    }
    Ok(current_model_status(&current))
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_model_inventory() -> Result<Vec<DictationModelInventoryEntry>, String> {
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "The local model folder is unavailable".to_string())?;
    Ok(inventory_for_home(&home))
}

#[cfg(target_os = "macos")]
fn inventory_for_home(home: &std::path::Path) -> Vec<DictationModelInventoryEntry> {
    let vocabulary = dictation::parakeet_vocabulary_directory(home);
    let vocabulary_size = if dictation::parakeet_vocabulary_present(&vocabulary) {
        model_cache_size(&vocabulary)
    } else {
        0
    };
    with_parakeet_vocabulary(speech_model_inventory(home), vocabulary_size)
}

/// The Parakeet dictionary model is listed after the Parakeet rows once its download is
/// complete (`vocabulary_size` > 0) and while a Parakeet model is installed: the note says it
/// goes with the last Parakeet model, so it is not shown without one. It is not removable on
/// its own: the last installed Parakeet row's `also_removes_bytes` says how much it frees.
#[cfg(target_os = "macos")]
fn with_parakeet_vocabulary(
    mut models: Vec<DictationModelInventoryEntry>,
    vocabulary_size: u64,
) -> Vec<DictationModelInventoryEntry> {
    let installed_parakeet = |entry: &DictationModelInventoryEntry| {
        entry.state == ModelState::Installed
            && DictationModel::from_id(entry.model_id).is_some_and(DictationModel::is_parakeet)
    };
    let installed = models
        .iter()
        .filter(|entry| installed_parakeet(entry))
        .count();
    if vocabulary_size == 0 || installed == 0 {
        return models;
    }
    for entry in models.iter_mut().filter(|entry| installed_parakeet(entry)) {
        // An installed Parakeet row always has a model id; removes_parakeet_vocabulary is
        // the rule dictation_model_delete runs.
        if DictationModel::from_id(entry.model_id)
            .is_some_and(|model| dictation::removes_parakeet_vocabulary(model, installed > 1))
        {
            entry.also_removes_bytes = vocabulary_size;
        }
    }
    let after_parakeet = models
        .iter()
        .rposition(|entry| {
            DictationModel::from_id(entry.model_id).is_some_and(DictationModel::is_parakeet)
        })
        .map_or(0, |index| index + 1);
    models.insert(
        after_parakeet,
        DictationModelInventoryEntry {
            model_id: dictation::PARAKEET_VOCABULARY_ID,
            model: "Parakeet dictionary model",
            state: ModelState::Installed,
            size_bytes: vocabulary_size,
            removable: false,
            also_removes_bytes: 0,
        },
    );
    models
}

#[cfg(target_os = "macos")]
fn speech_model_inventory(home: &std::path::Path) -> Vec<DictationModelInventoryEntry> {
    let entry = |model: DictationModel, model_id, name, directory: std::path::PathBuf| {
        let installed = model_files_present_for(&directory, model);
        DictationModelInventoryEntry {
            model_id,
            model: name,
            state: if installed {
                ModelState::Installed
            } else {
                ModelState::NotInstalled
            },
            size_bytes: if installed {
                model_cache_size(&directory)
            } else {
                0
            },
            removable: true,
            also_removes_bytes: 0,
        }
    };
    DictationModel::ALL
        .into_iter()
        .flat_map(|model| {
            let directory = model_cache_directory(home, model);
            if model == DictationModel::TinyAsr {
                // Each pack is its own row: it is downloaded and removed on its own.
                return tiny_asr::PACKS
                    .iter()
                    .map(|pack| entry(model, pack.inventory_id, pack.name, pack.folder(&directory)))
                    .collect();
            }
            vec![entry(model, model.id(), model.display_name(), directory)]
        })
        .collect()
}

#[cfg(target_os = "macos")]
fn model_cache_size(root: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(root) else {
        return 0;
    };
    entries
        .filter_map(Result::ok)
        .map(|entry| {
            let path = entry.path();
            let Ok(metadata) = std::fs::symlink_metadata(&path) else {
                return 0;
            };
            if metadata.file_type().is_symlink() {
                return 0;
            }
            if metadata.is_file() {
                metadata.len()
            } else if metadata.is_dir() {
                model_cache_size(&path)
            } else {
                0
            }
        })
        .sum()
}

#[cfg(target_os = "macos")]
fn home_folder() -> Option<std::path::PathBuf> {
    std::env::var_os("HOME").map(std::path::PathBuf::from)
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_model_delete(
    model_id: String,
    runtime: State<'_, DictationRuntime>,
) -> Result<Vec<DictationModelInventoryEntry>, String> {
    let home = home_folder().ok_or_else(|| "The local model folder is unavailable".to_string())?;
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation model storage is unavailable".to_string())?;
    remove_speech_model(&mut current, &home, &model_id, meeting_recorder::busy())?;
    drop(current);
    dictation_model_inventory()
}

/// Removes the files of one inventory entry. The model in use is only removed while nothing needs it.
#[cfg(target_os = "macos")]
fn remove_speech_model(
    current: &mut DictationRuntimeState,
    home: &std::path::Path,
    model_id: &str,
    transcribing: bool,
) -> Result<(), String> {
    // TinyASR is removed pack by pack, never as a whole.
    let pack = tiny_asr::pack_by_inventory_id(model_id);
    let model = match pack {
        Some(_) => Some(DictationModel::TinyAsr),
        None => DictationModel::from_id(model_id).filter(|model| *model != DictationModel::TinyAsr),
    }
    .ok_or_else(|| "Choose one of the supported local speech models".to_string())?;
    let in_use = current.model == model
        && (pack.is_none()
            || pack
                == current
                    .spoken_language
                    .as_deref()
                    .and_then(tiny_asr::pack_for));
    if !model_delete_allowed(
        in_use,
        current.model_state,
        current.capture_active,
        current.hotkey_state != HotkeyState::Disabled,
        current.meeting_recording,
    ) {
        return Err(format!(
            "{} is the model in use. Stop recording and turn off the {} shortcut, or switch to another model, before removing it",
            pack.map_or(model.display_name(), |pack| pack.name),
            current.hotkey_key.display_name()
        ));
    }
    if in_use && transcribing {
        return Err(STILL_TRANSCRIBING.into());
    }
    let model_path = pack.map_or_else(
        || model_cache_directory(home, model),
        |pack| pack.folder(&model_cache_directory(home, model)),
    );
    let cache_root = model_cache_root(home, model);
    remove_model_folder(&cache_root, &model_path)?;
    let other_parakeet_installed = DictationModel::ALL.into_iter().any(|other| {
        other != model
            && other.is_parakeet()
            && model_files_present_for(&model_cache_directory(home, other), other)
    });
    if dictation::removes_parakeet_vocabulary(model, other_parakeet_installed) {
        // Best effort: Parakeet is already gone, and a leftover folder is only disk space.
        let _ = remove_model_folder(&cache_root, &dictation::parakeet_vocabulary_directory(home));
    }
    if in_use {
        current.engine = None;
        current.model_state = ModelState::NotInstalled;
        current.model_progress = None;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn remove_model_folder(
    cache_root: &std::path::Path,
    model_path: &std::path::Path,
) -> Result<(), String> {
    if !path_is_safe_model_child(cache_root, model_path) {
        return Err("The local model path is not safe to remove".into());
    }
    match std::fs::symlink_metadata(model_path) {
        Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
            Err("The local model folder is not safe to remove".into())
        }
        Ok(_) => {
            std::fs::remove_dir_all(model_path)
                .map_err(|_| "Could not remove this local model".to_string())?;
            remove_empty_model_parents(cache_root, model_path);
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("Could not verify the local model folder".into()),
    }
}

/// A model kept a few folders down (Nemotron: `nemotron-multilingual/multilingual/2240ms`)
/// leaves empty folders above it when it goes. They are removed, up to but never including
/// the cache root, and only while empty: `remove_dir` refuses a folder with anything in it.
#[cfg(target_os = "macos")]
fn remove_empty_model_parents(cache_root: &std::path::Path, model_path: &std::path::Path) {
    let mut folder = model_path.parent();
    while let Some(current) = folder {
        if current == cache_root
            || !path_is_safe_model_child(cache_root, current)
            || std::fs::remove_dir(current).is_err()
        {
            return;
        }
        folder = current.parent();
    }
}

#[cfg(target_os = "macos")]
fn path_is_safe_model_child(root: &std::path::Path, child: &std::path::Path) -> bool {
    if !root.is_absolute()
        || !child.is_absolute()
        || !child.starts_with(root)
        || child == root
        || child.components().any(|component| {
            matches!(
                component,
                std::path::Component::CurDir | std::path::Component::ParentDir
            )
        })
    {
        return false;
    }
    let mut current = std::path::PathBuf::from(std::path::MAIN_SEPARATOR.to_string());
    for component in child
        .components()
        .filter(|part| matches!(part, std::path::Component::Normal(_)))
    {
        current.push(component);
        match std::fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
                return false;
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return true,
            Err(_) => return false,
        }
    }
    true
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_model_inventory() -> Result<Vec<DictationModelInventoryEntry>, String> {
    Err("Local speech models are available in the macOS app".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_model_delete(_model_id: String) -> Result<Vec<DictationModelInventoryEntry>, String> {
    Err("Local speech models are available in the macOS app".into())
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_model_select(
    model_id: String,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationModelStatus, String> {
    let model = DictationModel::from_id(&model_id)
        .ok_or_else(|| "Choose one of the supported local speech models".to_string())?;
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation model selection is unavailable".to_string())?;
    select_speech_model(
        &mut current,
        model,
        home_folder().as_deref(),
        meeting_recorder::busy(),
    )?;
    Ok(current_model_status(&current))
}

/// Said when the words of a stopped recording still need the model it was made with.
#[cfg(target_os = "macos")]
const STILL_TRANSCRIBING: &str =
    "The last recording is still being transcribed. Try again when it has finished";

#[cfg(target_os = "macos")]
fn select_speech_model(
    current: &mut DictationRuntimeState,
    model: DictationModel,
    home: Option<&std::path::Path>,
    transcribing: bool,
) -> Result<(), String> {
    if current.model == model {
        return Ok(());
    }
    if !model_switch_allowed(
        current.model_state,
        current.capture_active,
        current.hotkey_state != HotkeyState::Disabled,
    ) {
        return Err(format!(
            "Disable the {} shortcut, stop recording, and wait for setup before switching models",
            current.hotkey_key.display_name()
        ));
    }
    if transcribing {
        return Err(STILL_TRANSCRIBING.into());
    }
    current.model = model;
    current.translate_to_english = false;
    current.spoken_language = None;
    current.engine = None;
    current.model_state = selected_model_state(model, None, home);
    current.model_progress = None;
    Ok(())
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_set_translation_mode(
    enabled: bool,
    runtime: State<'_, DictationRuntime>,
) -> Result<bool, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation mode is unavailable".to_string())?;
    change_translation_mode(&mut current, enabled, meeting_recorder::busy())?;
    Ok(enabled)
}

#[cfg(target_os = "macos")]
fn change_translation_mode(
    current: &mut DictationRuntimeState,
    enabled: bool,
    transcribing: bool,
) -> Result<(), String> {
    if current.capture_active || current.meeting_recording {
        return Err("Stop recording before changing dictation mode".into());
    }
    if transcribing && enabled != current.translate_to_english {
        return Err(STILL_TRANSCRIBING.into());
    }
    if enabled && !current.model.whisper_supports_english_translation() {
        return Err("Speech-to-English translation requires Whisper Medium or Large v3".into());
    }
    current.translate_to_english = enabled;
    Ok(())
}

/// Every other model hears all its languages with the files it has. TinyASR's next language can
/// be in another pack, which is another model file: that is a model switch, with its rules.
#[cfg(target_os = "macos")]
fn change_spoken_language(
    current: &mut DictationRuntimeState,
    language: Option<String>,
    home: Option<&std::path::Path>,
    transcribing: bool,
) -> Result<(), String> {
    // Each stretch still waiting reads the language when its turn comes, whatever the model.
    if transcribing && language != current.spoken_language {
        return Err(STILL_TRANSCRIBING.into());
    }
    let pack = |language: Option<&str>| language.and_then(tiny_asr::pack_for);
    if current.model == DictationModel::TinyAsr
        && pack(language.as_deref()) != pack(current.spoken_language.as_deref())
    {
        if !model_switch_allowed(
            current.model_state,
            current.capture_active,
            current.hotkey_state != HotkeyState::Disabled,
        ) {
            return Err(format!(
                "Disable the {} shortcut, stop recording, and wait for setup before switching languages",
                current.hotkey_key.display_name()
            ));
        }
        current.engine = None;
        current.model_progress = None;
        current.model_state = selected_model_state(current.model, language.as_deref(), home);
    }
    current.spoken_language = language;
    Ok(())
}

/// The language a page asked for: None for Auto-detect, an error for one no model has.
#[cfg(target_os = "macos")]
fn spoken_language_choice(language: String) -> Result<Option<String>, String> {
    const LANGUAGES: &[&str] = &[
        "ar", "bn", "de", "en", "es", "fr", "gu", "hi", "id", "ja", "kn", "ko", "ml", "mr", "ms",
        "pt", "ru", "si", "ta", "te", "th", "ur", "zh",
    ];
    if language == "auto" {
        Ok(None)
    } else if LANGUAGES.contains(&language.as_str())
        || dictation::SENSEVOICE_LANGUAGES.contains(&language.as_str())
        || dictation::nemotron_language(Some(&language)) != "auto"
        || tiny_asr::pack_for(&language).is_some()
    {
        Ok(Some(language))
    } else {
        Err("Choose a supported spoken language or Auto-detect".into())
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_set_spoken_language(
    language: String,
    runtime: State<'_, DictationRuntime>,
) -> Result<Option<String>, String> {
    let selected = spoken_language_choice(language)?;
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation language preference is unavailable".to_string())?;
    if current.capture_active || current.meeting_recording {
        return Err("Stop recording before changing the spoken language".into());
    }
    spoken_language_allowed(current.model, selected.as_deref())?;
    change_spoken_language(
        &mut current,
        selected.clone(),
        home_folder().as_deref(),
        meeting_recorder::busy(),
    )?;
    Ok(selected)
}

#[tauri::command]
fn dictation_set_llm_polish(
    enabled: bool,
    runtime: State<'_, DictationRuntime>,
) -> Result<bool, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation cleanup settings are unavailable".to_string())?;
    current.llm_polish = enabled;
    Ok(enabled)
}

/// Notes on a meeting from the language model on this Mac. An error means the page uses the keyword rules instead. A
/// newer request ends an older one: the transcript it was reading has changed.
#[tauri::command]
async fn meeting_notes_summarize(
    app: tauri::AppHandle,
    transcript: String,
    own_notes: String,
) -> Result<meeting_notes::Summary, String> {
    static LATEST: AtomicU64 = AtomicU64::new(0);
    if transcript.len() > 1024 * 1024 || own_notes.len() > 128 * 1024 {
        return Err("The transcript is too long to summarise".into());
    }
    let request = LATEST.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let latest = || LATEST.load(Ordering::SeqCst) == request;
        let parts = meeting_notes::part_count(&transcript);
        let mut done = 0;
        meeting_notes::summarize(
            &transcript,
            &own_notes,
            || !latest(),
            |task, input| {
                let answer = meeting_notes::ask_model(task, input);
                if task == meeting_notes::Task::Extract && latest() {
                    done += 1;
                    let _ = app.emit(
                        "meeting-notes-progress",
                        serde_json::json!({ "done": done, "parts": parts }),
                    );
                }
                answer
            },
        )
        .map_err(str::to_owned)
    })
    .await
    .map_err(|_| "The summary could not be made on this Mac".to_string())?
}

#[tauri::command]
fn dictation_polish_available() -> bool {
    #[cfg(target_os = "macos")]
    {
        unsafe { officekit_dictation_polish_available() != 0 }
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

#[tauri::command]
fn dictation_set_streaming_commit(
    enabled: bool,
    runtime: State<'_, DictationRuntime>,
) -> Result<bool, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation speed settings are unavailable".to_string())?;
    current.streaming_commit = enabled;
    Ok(enabled)
}

/// Settings › Dictation: "Ready sound" (a quiet tick when the microphone is ready, off by default)
/// and "Keep mic ready" (0, 1, 2, 5 or 30 seconds after a dictation; 2 by default). Any other hold
/// is refused and nothing changes. A microphone already kept warm follows the new hold at once.
#[tauri::command]
fn dictation_set_mic_ready(
    ready_sound: bool,
    keep_seconds: u32,
) -> Result<serde_json::Value, String> {
    let keep_seconds = dictation::validate_keep_mic_ready_seconds(keep_seconds)?;
    #[cfg(target_os = "macos")]
    {
        let code = unsafe {
            officekit_dictation_set_mic_ready(i32::from(ready_sound), keep_seconds as i32)
        };
        if code != 0 {
            return Err("The microphone settings could not be changed".into());
        }
    }
    Ok(serde_json::json!({"readySound": ready_sound, "keepSeconds": keep_seconds}))
}

fn raw_audio_directory(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join("raw-audio"))
        .map_err(|_| "The raw audio folder is unavailable".to_string())
}

/// Turn the troubleshooting copy of each dictation's raw audio on or off (off at every launch
/// until the page asks). Turning it off keeps what is saved until it expires or is cleared.
#[tauri::command]
fn dictation_set_raw_audio(
    enabled: bool,
    app: tauri::AppHandle,
    runtime: State<'_, DictationRuntime>,
) -> Result<bool, String> {
    let directory = enabled.then(|| raw_audio_directory(&app)).transpose()?;
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation settings are unavailable".to_string())?;
    current.raw_audio_directory = directory;
    Ok(enabled)
}

#[tauri::command]
fn raw_audio_status(app: tauri::AppHandle) -> Result<raw_audio::Stats, String> {
    Ok(raw_audio::stats(&raw_audio_directory(&app)?))
}

#[tauri::command]
fn raw_audio_clear(app: tauri::AppHandle) -> Result<usize, String> {
    Ok(raw_audio::clear(&raw_audio_directory(&app)?))
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn raw_audio_show(app: tauri::AppHandle) -> Result<(), String> {
    let directory = raw_audio_directory(&app)?;
    std::fs::create_dir_all(&directory)
        .map_err(|_| "The raw audio folder could not be opened".to_string())?;
    std::process::Command::new("open")
        .arg(&directory)
        .spawn()
        .map(|_| ())
        .map_err(|_| "The raw audio folder could not be opened".to_string())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn raw_audio_show(_app: tauri::AppHandle) -> Result<(), String> {
    Err("Showing the raw audio folder is available on macOS only".to_string())
}

/// Delete expired raw audio now and then every hour, whether or not the switch is on.
fn start_raw_audio_sweeper(app: &tauri::AppHandle) {
    let Ok(directory) = raw_audio_directory(app) else {
        return;
    };
    let _ = thread::Builder::new()
        .name("raw-audio-sweep".into())
        .spawn(move || loop {
            if let Some(now) = unix_now() {
                raw_audio::sweep(&directory, now);
            }
            thread::sleep(Duration::from_secs(60 * 60));
        });
}

#[tauri::command]
fn dictation_set_context_options(
    app_context: bool,
    field_text: bool,
    runtime: State<'_, DictationRuntime>,
) -> Result<(), String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation context settings are unavailable".to_string())?;
    current.context_options = dictation_quality::ContextOptions {
        app_context,
        field_text,
    };
    if !current.context_options.wants_context() {
        current.clear_focus_context();
    }
    Ok(())
}

#[tauri::command]
fn dictation_set_vocabulary(
    terms: Vec<String>,
    runtime: State<'_, DictationRuntime>,
) -> Result<usize, String> {
    let accepted = dictation_quality::validate_vocabulary_terms(&terms)?;
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation vocabulary is unavailable".to_string())?;
    current.vocabulary_terms = accepted;
    Ok(current.vocabulary_terms.len())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_set_spoken_language(_language: String) -> Result<Option<String>, String> {
    Err("Spoken-language hints are available in the macOS app".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_set_translation_mode(_enabled: bool) -> Result<bool, String> {
    Err("Local speech translation is available in the macOS app".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_model_select(_model_id: String) -> Result<DictationModelStatus, String> {
    Err(dictation_status_for(ModelState::Unsupported, DictationModel::ParakeetV3).message)
}

/// Marks the model in use as preparing. A status is the answer when there is nothing to start.
#[cfg(target_os = "macos")]
fn begin_prepare(
    current: &mut DictationRuntimeState,
) -> Result<Option<DictationModelStatus>, String> {
    if current.model == DictationModel::TinyAsr && current.spoken_language.is_none() {
        return Err(CHOOSE_LANGUAGE.into());
    }
    match request_prepare(current.model_state) {
        PrepareDecision::Unsupported => {
            Err(dictation_status_for(ModelState::Unsupported, current.model).message)
        }
        PrepareDecision::AlreadyPreparing => {
            let mut status = dictation_status_for(ModelState::Preparing, current.model);
            status.progress = current.model_progress.clone();
            Ok(Some(status))
        }
        PrepareDecision::AlreadyReady => {
            Ok(Some(dictation_status_for(ModelState::Ready, current.model)))
        }
        PrepareDecision::Start => {
            current.model_state = ModelState::Preparing;
            current.model_progress = Some(DictationModelProgress {
                phase: "checking",
                fraction: Some(0.0),
                bytes_downloaded: None,
                bytes_total: None,
                completed_files: None,
                total_files: None,
            });
            Ok(None)
        }
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn dictation_prepare_model(
    app: tauri::AppHandle,
    runtime: State<'_, DictationRuntime>,
) -> Result<DictationModelStatus, String> {
    let mut current = runtime
        .0
        .lock()
        .map_err(|_| "Dictation model setup is unavailable".to_string())?;
    if let Some(status) = begin_prepare(&mut current)? {
        return Ok(status);
    }
    let model = current.model;
    let spoken_language = current.spoken_language.clone();
    let registered_engine = current.engine.as_ref().and_then(|engine| {
        let failed = engine.try_lock().is_ok_and(|model| model.error().is_some());
        (!failed).then(|| engine.clone())
    });
    drop(current);

    let spawn_result = thread::Builder::new()
        .name("officekit-speech-model-setup".into())
        .spawn(move || {
            // Explicit preparation resolves the same registered slot as first use.
            // Do not load a second model alongside a preview or Coach decode.
            if let Some(engine) = registered_engine {
                let result = engine
                    .lock()
                    .map_err(|_| "The local speech model is unavailable".to_string())
                    .and_then(|mut model| model.get_or_load().map(|_| ()));
                if let Some(runtime) = app.try_state::<DictationRuntime>() {
                    if let Ok(mut current) = runtime.0.lock() {
                        current.model_state = if result.is_ok() {
                            ModelState::Ready
                        } else {
                            ModelState::Failed
                        };
                        current.model_progress = None;
                    }
                }
                return;
            }
            let prepared = if model.whisper_variant().is_some() {
                load_whisper_context(model, &app).map(DictationEngine::Whisper)
            } else if model == DictationModel::TinyAsr {
                ensure_pinned_model_files(model, spoken_language.as_deref(), &app)
                    .and_then(|directory| tiny_asr::Engine::open(&directory))
                    .map(DictationEngine::Tiny)
            } else {
                FluidAudio::new()
                    .map_err(|_| "Could not initialize local speech".to_string())
                    .and_then(|engine| {
                        if !engine.is_apple_silicon() {
                            return Err("This model requires Apple Silicon".to_string());
                        }
                        match model {
                            DictationModel::ParakeetV2 => {
                                let context = Box::new(FluidModelProgressContext {
                                    app: app.clone(),
                                    model,
                                });
                                let context_ptr = (&*context as *const FluidModelProgressContext)
                                    .cast_mut()
                                    .cast::<std::ffi::c_void>();
                                engine
                                    .init_asr_version_with_progress(
                                        2,
                                        fluid_model_progress_callback,
                                        context_ptr,
                                    )
                                    .map(|()| DictationEngine::Fluid(engine))
                                    .map_err(|_| "Could not load Parakeet v2".to_string())
                            }
                            DictationModel::ParakeetV3 => {
                                let context = Box::new(FluidModelProgressContext {
                                    app: app.clone(),
                                    model,
                                });
                                let context_ptr = (&*context as *const FluidModelProgressContext)
                                    .cast_mut()
                                    .cast::<std::ffi::c_void>();
                                engine
                                    .init_asr_version_with_progress(
                                        3,
                                        fluid_model_progress_callback,
                                        context_ptr,
                                    )
                                    .map(|()| DictationEngine::Fluid(engine))
                                    .map_err(|_| "Could not load Parakeet v3".to_string())
                            }
                            DictationModel::ParakeetUnifiedEn
                            | DictationModel::Qwen3Asr
                            | DictationModel::SenseVoiceSmall
                            | DictationModel::Nemotron35Asr => {
                                ensure_pinned_model_files(model, None, &app).and_then(|directory| {
                                    let loaded = match model {
                                        DictationModel::Qwen3Asr => {
                                            engine.init_qwen3_asr_cached(&directory)
                                        }
                                        DictationModel::SenseVoiceSmall => {
                                            engine.init_sensevoice_cached(&directory)
                                        }
                                        DictationModel::Nemotron35Asr => {
                                            engine.init_nemotron_cached(&directory)
                                        }
                                        _ => engine.init_unified_asr_cached(&directory),
                                    };
                                    loaded
                                        .map(|()| DictationEngine::Fluid(engine))
                                        .map_err(|_| {
                                            format!("Could not load {}", model.display_name())
                                        })
                                })
                            }
                            DictationModel::TinyAsr
                            | DictationModel::WhisperTiny
                            | DictationModel::WhisperBase
                            | DictationModel::WhisperSmall
                            | DictationModel::WhisperMedium
                            | DictationModel::WhisperLargeV3
                            | DictationModel::WhisperLargeV3Turbo
                            | DictationModel::WhisperLargeV3TurboQ5 => {
                                Err("The selected speech model is unavailable".to_string())
                            }
                        }
                    })
            };

            if let Some(runtime) = app.try_state::<DictationRuntime>() {
                if let Ok(mut current) = runtime.0.lock() {
                    match prepared {
                        Ok(engine) => {
                            current.engine = Some(Arc::new(Mutex::new(
                                speech_model::SpeechModel::loaded(engine),
                            )));
                            current.model_state = ModelState::Ready;
                            current.model_progress = None;
                        }
                        Err(_) => {
                            current.model_state = ModelState::Failed;
                            current.model_progress = None;
                        }
                    }
                }
            }
        });

    if spawn_result.is_err() {
        if let Ok(mut current) = runtime.0.lock() {
            current.model_state = ModelState::Failed;
        }
        return Err("Could not start speech model setup".into());
    }

    Ok(dictation_status_for(ModelState::Preparing, model))
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn dictation_prepare_model() -> Result<DictationModelStatus, String> {
    Err(dictation_status_for(ModelState::Unsupported, DictationModel::ParakeetV3).message)
}

/// Whether Python runs, for the page. The same value is sent as the event `backend-state`.
#[tauri::command]
fn backend_state(backend: State<'_, Arc<backend::Backend>>) -> backend::Snapshot {
    backend.snapshot()
}

/// Starts Python before the page needs it. Returns at once.
#[tauri::command]
fn backend_prewarm(backend: State<'_, Arc<backend::Backend>>) -> backend::Snapshot {
    backend.prewarm();
    backend.snapshot()
}

#[tauri::command]
fn officekit_api_token(token: State<'_, BackendApiToken>) -> String {
    token.0.clone()
}

#[tauri::command]
fn officekit_api_origin(address: State<'_, GatewayAddress>) -> String {
    format!("http://{}", address.0)
}

#[tauri::command]
fn file_intake_pending(
    queue: State<'_, workspace_native::FileIntakeQueue>,
) -> Result<Vec<serde_json::Value>, String> {
    queue.pending()
}

#[tauri::command]
fn file_intake_ack(
    selection_id: String,
    queue: State<'_, workspace_native::FileIntakeQueue>,
) -> Result<(), String> {
    queue.acknowledge(&selection_id)
}

/// Whether Python answers at `address`. The port is free while Python is stopped, so another process may have
/// taken it: the answer must prove it knows the token, and the token itself is not sent.
fn backend_is_ready(address: SocketAddr, token: &str) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(&address, BACKEND_CONNECT_TIMEOUT) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(BACKEND_CONNECT_TIMEOUT));
    let challenge = Uuid::new_v4().simple().to_string();
    let request = health_request(&address.to_string(), &challenge);
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = Vec::with_capacity(512);
    if stream
        .take((MAX_HEALTH_RESPONSE_BYTES + 1) as u64)
        .read_to_end(&mut response)
        .is_err()
        || response.len() > MAX_HEALTH_RESPONSE_BYTES
    {
        return false;
    }
    health_response_is_accepted(&response, token, &challenge)
}

fn health_request(address: &str, challenge: &str) -> String {
    format!(
        "GET /api/health HTTP/1.0\r\nHost: {address}\r\nX-OfficeKit-Challenge: {challenge}\r\nConnection: close\r\n\r\n"
    )
}

fn startup_event_is_failure(event: &CommandEvent) -> bool {
    matches!(event, CommandEvent::Terminated(_) | CommandEvent::Error(_))
}

fn health_proof_is_valid(proof: &str, token: &str, challenge: &str) -> bool {
    use hmac::{Hmac, KeyInit, Mac};
    let Ok(mut expected) = Hmac::<sha2::Sha256>::new_from_slice(token.as_bytes()) else {
        return false;
    };
    expected.update(b"officekit-health:");
    expected.update(challenge.as_bytes());
    let expected = expected.finalize().into_bytes();
    // Each challenge is used once, so the time this comparison takes tells nobody anything.
    proof
        == expected
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
}

fn health_response_is_accepted(response: &[u8], token: &str, challenge: &str) -> bool {
    if response.len() > MAX_HEALTH_RESPONSE_BYTES {
        return false;
    }
    let Ok(response) = std::str::from_utf8(response) else {
        return false;
    };
    let Some((headers, body)) = response.split_once("\r\n\r\n") else {
        return false;
    };
    if !headers
        .lines()
        .next()
        .is_some_and(|line| line.starts_with("HTTP/1.1 200 ") || line.starts_with("HTTP/1.0 200 "))
    {
        return false;
    }
    let Ok(payload) = serde_json::from_str::<serde_json::Value>(body) else {
        return false;
    };
    payload.get("service").and_then(|value| value.as_str()) == Some("officekit-api")
        && payload.get("status").and_then(|value| value.as_str()) == Some("ok")
        && payload.get("version").and_then(|value| value.as_str()) == Some(BACKEND_VERSION)
        && payload
            .get("proof")
            .and_then(|value| value.as_str())
            .is_some_and(|proof| health_proof_is_valid(proof, token, challenge))
}

const POLISH_TIMEOUT_MILLISECONDS: u64 = 4_000;

#[cfg(target_os = "macos")]
fn polish_with_system_model(text: &str) -> Result<String, &'static str> {
    let mut output = vec![0_u8; text.len().saturating_mul(2).max(256)];
    let written = unsafe {
        officekit_dictation_polish(
            text.as_ptr(),
            text.len() as u64,
            output.as_mut_ptr(),
            output.len() as u64,
            POLISH_TIMEOUT_MILLISECONDS,
        )
    };
    let written = usize::try_from(written).map_err(|_| "output-too-large")?;
    if written == 0 {
        return Err("model-unavailable");
    }
    let rewritten = std::str::from_utf8(&output[..written]).map_err(|_| "invalid-output")?;
    dictation_quality::accept_llm_output(text, rewritten)
}

/// Cleans the transcript in the app and checks the result can be pasted.
fn cleanup_dictation_text(
    transcript: &str,
    dictionary: &BTreeMap<String, String>,
    smart: bool,
    language: Option<&str>,
    words: &[String],
) -> Result<CleanupOutcome, String> {
    let cleaned = dictation_cleanup::clean(transcript, dictionary, smart, language, words)
        .map_err(|_| "Dictation cleanup input is invalid".to_string())?;
    validate_paste_text(&cleaned.text)
        .map_err(|_| "Local transcript cleanup returned an invalid result".to_string())?;
    Ok(CleanupOutcome {
        text: cleaned.text,
        after_smart: cleaned.after_smart,
        dictionary_changes: cleaned
            .changes
            .into_iter()
            .map(|change| DictionaryChange {
                from: change.from,
                to: change.to,
            })
            .collect(),
    })
}

#[cfg(target_os = "macos")]
fn stop_dictation(app: &tauri::AppHandle) {
    if let Some(runtime) = app.try_state::<DictationRuntime>() {
        if let Ok(mut current) = runtime.0.lock() {
            current.hotkey_state = HotkeyState::Disabled;
            if current.meeting_recording {
                let last_audio = meeting_recorder::stop_capture_and_take_audio();
                if let Some(tx) = current.meeting_stop_tx.take() {
                    let _ = tx.send(last_audio);
                }
                current.meeting_recording = false;
            }
            if current.capture_active {
                let _ = unsafe { officekit_dictation_stop_capture() };
                current.set_capture_active(false);
                current.clear_session_text();
            }
            unsafe { officekit_dictation_clear_samples() };
        }
    }
    unsafe {
        officekit_dictation_stop_hotkey_monitor();
        officekit_dictation_release_warm_microphone();
    }
}

#[cfg(not(target_os = "macos"))]
fn stop_dictation(_app: &tauri::AppHandle) {}

fn license_guarded<R, F>(
    gate: LicenseGate,
    inner: F,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static
where
    R: tauri::Runtime,
    F: Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
{
    license_guarded_with_clock(gate, unix_now, inner)
}

/// `license_guarded` with an injectable clock (a `None` reading denies every paid command).
fn license_guarded_with_clock<R, C, F>(
    gate: LicenseGate,
    clock: C,
    inner: F,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static
where
    R: tauri::Runtime,
    C: Fn() -> Option<u64> + Send + Sync + 'static,
    F: Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
{
    let dev_unlock =
        license_gate::dev_unlock_enabled(std::env::var("OFFICEKIT_DEV_UNLOCK").ok().as_deref());
    move |invoke| {
        if !dev_unlock {
            if let Err(code) = license_gate::command_guard(&gate, invoke.message.command(), clock())
            {
                invoke.resolver.reject(code);
                return true;
            }
        }
        inner(invoke)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// The most files kept while startup is still running. More than this in one launch is dropped.
const MAX_PENDING_OPENED_FILES: usize = 256;

/// Files macOS asked OfficeKit to open before startup finished. Managed on the builder, so it exists
/// before setup runs; setup hands them to the file intake once the backend is healthy.
#[derive(Default)]
struct PendingOpenedFiles(Mutex<Vec<std::path::PathBuf>>);

impl PendingOpenedFiles {
    fn push(&self, paths: Vec<std::path::PathBuf>) {
        if let Ok(mut pending) = self.0.lock() {
            let room = MAX_PENDING_OPENED_FILES.saturating_sub(pending.len());
            pending.extend(paths.into_iter().take(room));
        }
    }

    fn take(&self) -> Vec<std::path::PathBuf> {
        self.0
            .lock()
            .map(|mut pending| std::mem::take(&mut *pending))
            .unwrap_or_default()
    }
}

/// Files macOS asked OfficeKit to open (Finder "Open with", a file dropped on the Dock icon): registers
/// them with the backend and hands the selection to the file-intake queue. The grant is read-write on those files
/// alone (`workspace_native::register_file_intake`), because Rename is one of the tools offered for them.
///
/// On a cold launch macOS sends the files before startup has run, so nothing here may assume the
/// backend exists: until it does, the files wait in `PendingOpenedFiles` (a panic in this macOS
/// callback cannot unwind and aborts the app).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn open_files_from_finder<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    paths: Vec<std::path::PathBuf>,
) {
    let ready = (
        app.try_state::<BackendApiAddress>(),
        app.try_state::<BackendApiToken>(),
        app.try_state::<workspace_native::NativeGrantToken>(),
        app.try_state::<workspace_native::FileIntakeQueue>(),
    );
    let (Some(address), Some(api_token), Some(native_token), Some(_)) = ready else {
        if let Some(pending) = app.try_state::<PendingOpenedFiles>() {
            pending.push(paths);
        }
        return;
    };
    let address = address.0;
    let api_token = api_token.0.clone();
    let native_token = native_token.0.clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !paid_features_unlocked(&app_handle) {
            let _ = app_handle.emit(
                "officekit-file-drop-locked",
                serde_json::json!({"files":[]}),
            );
            return;
        }
        let result =
            workspace_native::register_file_intake(paths, address, &native_token, &api_token);
        match result {
            Ok(selection) => {
                let id = selection
                    .get("id")
                    .cloned()
                    .unwrap_or(serde_json::Value::Null);
                let queued = app_handle
                    .state::<workspace_native::FileIntakeQueue>()
                    .push_with_source(selection, "open_with");
                let _ = app_handle.emit(
                    if queued.is_ok() {
                        "officekit-file-intake"
                    } else {
                        "officekit-file-intake-error"
                    },
                    if queued.is_ok() {
                        serde_json::json!({"selectionId":id})
                    } else {
                        serde_json::json!({"message":queued.unwrap_err()})
                    },
                );
            }
            Err(error) => {
                let _ = app_handle.emit(
                    "officekit-file-intake-error",
                    serde_json::json!({"message":error}),
                );
            }
        }
    });
}

pub fn run() {
    panic_log::install();
    crash_restart::startup();
    let gate = LicenseGate::new();
    license_startup_check(&gate);
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            GlobalShortcutBuilder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed
                        && shortcut == &workspace_native::media_clipboard_shortcut()
                    {
                        let _ = app.emit("officekit-media-clipboard-hotkey", ());
                    }
                })
                .build(),
        );
    let builder = builder.on_window_event(|window, event| {
        if let tauri::WindowEvent::Moved(position) = event {
            if window.label() == coach_workspace::WINDOW_LABEL {
                // The Live Workspace is dragged freely (also to another display) and reopens where it was left.
                coach_workspace::remember_position(window.app_handle(), position.x, position.y);
            } else if let Some(webview) = window.app_handle().get_webview_window(window.label()) {
                handle_window_moved(&webview);
            }
        }
        // A click on the reminder mascot focuses it before the web layer sends any action, and macOS can answer
        // the resulting activation with a reopen event. Noting the focus here means that reopen is ignored even
        // when it arrives after the mascot has already hidden.
        if window.label() == "ergonomics" && matches!(event, tauri::WindowEvent::Focused(true)) {
            ergonomics::note_companion_press();
        }
        #[cfg(target_os = "macos")]
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if should_keep_background_after_main_window_close(window.label()) {
                api.prevent_close();
                let _ = window.hide();
            }
        }

        if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) = event
        {
            let media_target = window
                .try_state::<workspace_native::MediaDropEnabled>()
                .and_then(|enabled| enabled.target_at(position.x, position.y));
            let app = window.app_handle().clone();
            let window = window.clone();
            let paths = paths.clone();
            let address = app.state::<BackendApiAddress>().0;
            let api_token = app.state::<BackendApiToken>().0.clone();
            let native_token = app.state::<workspace_native::NativeGrantToken>().0.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if !paid_features_unlocked(&app) {
                    let held = window.state::<workspace_native::LockedDrop>().hold(paths);
                    let _ = window.emit("officekit-file-drop-locked", held);
                    return;
                }
                let result = if media_target.is_some() {
                    workspace_native::register_media_drop(paths, address, &native_token, &api_token)
                } else {
                    workspace_native::register_window_drop(
                        paths,
                        address,
                        &native_token,
                        &api_token,
                    )
                };
                if media_target.is_none() {
                    match result {
                        Ok(selection) => {
                            let id = selection
                                .get("id")
                                .cloned()
                                .unwrap_or(serde_json::Value::Null);
                            let queued = window
                                .state::<workspace_native::FileIntakeQueue>()
                                .push_with_source(selection, "drop");
                            let _ = window.emit(
                                if queued.is_ok() {
                                    "officekit-file-intake"
                                } else {
                                    "officekit-file-intake-error"
                                },
                                if queued.is_ok() {
                                    serde_json::json!({"selectionId":id})
                                } else {
                                    serde_json::json!({"message":queued.unwrap_err()})
                                },
                            );
                        }
                        Err(error) => {
                            let _ = window.emit(
                                "officekit-file-intake-error",
                                serde_json::json!({"message":error}),
                            );
                        }
                    }
                    return;
                }
                let event_name = if result.is_ok() {
                    "officekit-media-file-drop"
                } else {
                    "officekit-media-file-drop-error"
                };
                let payload = result
                    .map(|mut selection| {
                        if media_target
                            .as_deref()
                            .is_some_and(|target| target != "manual")
                        {
                            selection["presetZoneId"] =
                                serde_json::Value::String(media_target.unwrap());
                        }
                        selection
                    })
                    .unwrap_or_else(|error| serde_json::json!({"message":error}));
                let _ = window.emit(event_name, payload);
            });
        }
    });
    #[cfg(target_os = "macos")]
    let builder = builder.menu(quit_guard::app_menu);
    let builder =
        builder.on_menu_event(|app, event| quit_guard::on_menu_event(app, event.id().as_ref()));
    let builder = builder.setup(|app| {
        quit_guard::listen(app.handle());
        let coach_directory = app.path().app_data_dir()?;
        let coach_runtime = speech_coach::CoachRuntime::load(coach_directory);
        // Restoring only lets the coach join a dictation; no microphone engine is started at
        // launch (one started inside the setup hook delivered no audio).
        speech_coach::restore_saved_capture(&coach_runtime);
        #[cfg(target_os = "macos")]
        {
            let _ = COACH_PANEL_APP.set(app.handle().clone());
            unsafe { officekit_dictation_coach_set_close_callback(on_coach_panel_close) };
            unsafe { officekit_dictation_coach_set_menu_callback(on_coach_menu_row) };
        }
        app.manage(coach_runtime);
        start_raw_audio_sweeper(app.handle());
        #[cfg(target_os = "macos")]
        meeting_recorder::start_sweeper(app.handle());
        app.manage(coach_workspace::CoachWorkspaceRuntime::default());
        // Tell the webviews whenever the licence state changes so they can re-run initialisers
        // that were refused while locked. Payload: the lowercase state word only.
        let state_handle = app.handle().clone();
        #[cfg(target_os = "macos")]
        let dictation_dev_unlock =
            license_gate::dev_unlock_enabled(std::env::var("OFFICEKIT_DEV_UNLOCK").ok().as_deref());
        app.state::<LicenseGate>().on_change(move |state| {
            let _ = state_handle.emit(license_gate::STATE_CHANGED_EVENT, state);
            // Desktops starts its native side when the licence becomes Active and stops it when it lapses.
            desktops::licence_changed(&state_handle);
            // Push-to-talk stops when the licence lapses; the webview turns it back on after activating.
            #[cfg(target_os = "macos")]
            if licence_lapse_stops_dictation(state, dictation_dev_unlock)
                && dictation_commands_enabled(env!("OFFICEKIT_RELEASE_PROFILE"))
            {
                let app = state_handle.clone();
                let _ = state_handle.run_on_main_thread(move || {
                    if let Some(runtime) = app.try_state::<DictationRuntime>() {
                        let _ = dictation_hotkey_disable(app.clone(), runtime);
                    }
                });
            }
            // Clipboard history starts and stops with the licence too.
            global_clipboard::request_refresh();
        });
        if ergonomics_access::profile_enabled(env!("OFFICEKIT_RELEASE_PROFILE")) {
            ergonomics::start(app.handle());
        }
        app.manage(WindowSnapState::default());
        app.manage(update_download::UpdateDownloadState::new());
        app.manage(meeting_result::MeetingResultState::default());
        app.manage(global_desktop::GlobalDesktopRuntime::default());
        app.manage(menu_stats::MenuStatsRuntime::default());
        menu_stats::restore(app.handle());
        // Desktops runs only while the licence is Active (owner decision 5), as the capture bar does.
        let desktops_gate = app.state::<LicenseGate>().inner().clone();
        let desktops_dev_unlock =
            license_gate::dev_unlock_enabled(std::env::var("OFFICEKIT_DEV_UNLOCK").ok().as_deref());
        app.manage(desktops::DesktopsRuntime::new(Box::new(move || {
            desktops_dev_unlock || license_gate::require_paid(&desktops_gate, unix_now()).is_ok()
        })));
        desktops::restore(app.handle());
        app.manage(app_settings::AppSettingsRuntime::default());
        app_settings::restore(app.handle());
        if dictation_commands_enabled(env!("OFFICEKIT_RELEASE_PROFILE")) {
            window_runtime::start(app.handle());
            global_desktop::restore_on_launch(app.handle());
        }
        app.manage(workspace_native::MediaDropEnabled::default());
        app.manage(workspace_native::FileIntakeQueue::default());
        app.manage(workspace_native::LockedDrop::default());
        app.manage(workspace_native::MediaClipboardHotkeyEnabled::default());
        #[cfg(target_os = "macos")]
        let model_directory = app
            .path()
            .home_dir()
            .ok()
            .map(|home| model_cache_directory(&home, DictationModel::ParakeetV3));
        #[cfg(not(target_os = "macos"))]
        let model_directory: Option<std::path::PathBuf> = None;
        let apple_silicon = cfg!(target_os = "macos") && cfg!(target_arch = "aarch64");
        app.manage(DictationRuntime::new(
            model_directory.as_deref(),
            apple_silicon,
        ));
        #[cfg(target_os = "macos")]
        thread::Builder::new()
            .name("officekit-speech-coach-asr".into())
            .spawn({
                let handle = app.handle().clone();
                move || run_speech_coach_analyzer(handle)
            })
            .map_err(|error| {
                std::io::Error::other(format!("Speech Coach analyzer could not start: {error}"))
            })?;

        let preferred = BACKEND_ADDRESS
            .parse::<SocketAddr>()
            .expect("valid loopback address");
        let gateway_listener = bind_gateway_from(preferred)?;
        app.manage(GatewayAddress(gateway_listener.local_addr()?));
        // Only macOS ships a build that starts fast enough to be stopped when idle.
        let on_demand = cfg!(target_os = "macos");
        let backend = backend::Backend::new(
            TcpListener::bind("127.0.0.1:0")?.local_addr()?,
            on_demand.then_some(backend::IDLE_STOP_AFTER),
        );
        app.manage(backend.clone());
        let app_listener = TcpListener::bind("127.0.0.1:0")?;
        let address = app_listener.local_addr()?;
        app.manage(BackendApiAddress(address));

        let api_token = Uuid::new_v4().to_string();
        let native_token = Uuid::new_v4().to_string();
        app.manage(BackendApiToken(api_token.clone()));
        app.manage(workspace_native::NativeGrantToken(native_token.clone()));
        let agent_token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        app.manage(AgentToken(agent_token.clone()));
        let python = backend_process::PythonProcess::new(
            app.handle().clone(),
            backend.clone(),
            backend_process::Tokens {
                api: api_token.clone(),
                native: native_token.clone(),
                agent: agent_token.clone(),
            },
            app.state::<LicenseGate>().inner().clone(),
        )
        .map_err(|_| std::io::Error::other("OfficeKit licence push could not be configured"))?;
        app.manage(LicensePushClient(python.clone()));
        let watches = folder_watches::FolderWatches::new(
            Arc::new(media_worker::MediaWorker {
                address,
                api_token: api_token.clone(),
                native_token: native_token.clone(),
            }),
            media_pipelines::default_path(),
        );
        app.manage(watches.clone());
        let own_routes_app = app.handle().clone();
        let gateway = gateway::Gateway::new(
            api_token.clone(),
            gateway::AgentAccess {
                token: agent_token.clone(),
                allows: agent_session::is_agent_route,
            },
            backend.clone(),
            move |method, path| {
                own_routes::owns(method, path)
                    || own_routes::deletes_watched_pipeline(&watches, method, path)
            },
            Arc::new(move |method, target, body| {
                own_routes::answer(&own_routes_app, method, target, body)
            }),
        );
        let gateway_port = gateway_listener.local_addr()?.port();
        tauri::async_runtime::spawn(gateway.serve(gateway_listener));
        tauri::async_runtime::spawn(
            gateway::Gateway::for_app(api_token.clone(), backend.clone()).serve(app_listener),
        );
        agent_session::publish(gateway_port, &agent_token);
        thread::Builder::new()
            .name("officekit-backend-supervisor".into())
            .spawn({
                let (backend, python) = (backend.clone(), python.clone());
                move || backend.run(&python)
            })?;
        if !on_demand {
            backend.prewarm();
        } else if let Some(folder) = clipboard_store::support_directory() {
            let backend = backend.clone();
            tauri::async_runtime::spawn(async move {
                let marker = folder.join("python-started-version");
                backend
                    .start_once_for(env!("CARGO_PKG_VERSION"), &marker)
                    .await;
            });
        }
        let mut changes = backend.changes();
        let page = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            while changes.changed().await.is_ok() {
                let _ = page.emit_to("main", "backend-state", backend.snapshot());
            }
        });
        if dictation_commands_enabled(env!("OFFICEKIT_RELEASE_PROFILE")) {
            global_clipboard::start(app.handle());
        }
        // The capture bar pauses while the licence is not Active (owner, 2026-11-28).
        let capture_gate = app.state::<LicenseGate>().inner().clone();
        let capture_dev_unlock =
            license_gate::dev_unlock_enabled(std::env::var("OFFICEKIT_DEV_UNLOCK").ok().as_deref());
        capture_bar::start(
            app.handle(),
            capture_bar::Sidecar {
                address,
                api_token: api_token.clone(),
                native_token: native_token.clone(),
                pipelines: media_pipelines::default_path(),
            },
            Box::new(move || {
                capture_dev_unlock || license_gate::require_paid(&capture_gate, unix_now()).is_ok()
            }),
        );
        // The weekly storage check runs here in the menu-bar process, so the window need not be open.
        let storage_gate = app.state::<LicenseGate>().inner().clone();
        storage_auto::start(
            app.handle(),
            storage_auto::Sidecar {
                address,
                api_token: api_token.clone(),
                native_token: native_token.clone(),
            },
            Box::new(move || {
                capture_dev_unlock || license_gate::require_paid(&storage_gate, unix_now()).is_ok()
            }),
        );
        workspace_native::install_tray(app.handle())?;
        // Checks the licence now and every PUSH_INTERVAL, also after a sleep that outlasted it, and
        // passes it on to a running Python. A new one gets it as part of its start.
        let gate = app.state::<LicenseGate>().inner().clone();
        thread::spawn(move || {
            license_gate::run_push_loop(
                |delay| {
                    backend::wait_awake_or_asleep(delay, std::time::SystemTime::now);
                    true
                },
                || license_push_tick(&gate, &python),
            );
        });
        // Files Finder sent before startup finished are opened now.
        let waiting = app.state::<PendingOpenedFiles>().take();
        if !waiting.is_empty() {
            open_files_from_finder(app.handle(), waiting);
        }
        Ok(())
    });
    // Every webview invoke passes `command_guard` first: exempt commands run, paid and
    // unclassified commands are rejected with `license_required` unless the licence is Active.
    let guard_gate = gate.clone();
    let builder = builder.manage(gate);
    // Before setup: Finder can hand OfficeKit files before startup has run (see `open_files_from_finder`).
    let builder = builder
        .manage(PendingOpenedFiles::default())
        .manage(intro_film::IntroFilm::default());
    let builder = if dictation_commands_enabled(env!("OFFICEKIT_RELEASE_PROFILE")) {
        builder.invoke_handler(restrict_companion_invoke(license_guarded(
            guard_gate,
            tauri::generate_handler![
                ergonomics::ergonomics_get_state,
                ergonomics::ergonomics_update_settings,
                ergonomics::ergonomics_reminder_action,
                ergonomics::ergonomics_companion_hit_areas,
                ergonomics::ergonomics_preview,
                ergonomics::ergonomics_motion_action,
                ergonomics::ergonomics_calendar_action,
                ergonomics::ergonomics_quick_controls_status,
                ergonomics::ergonomics_quick_controls_set_enabled,
                window_snap,
                window_snap_set_edge_enabled,
                backend_state,
                backend_prewarm,
                open_network_settings,
                open_cloudflare_speed_test,
                open_checkout_page,
                open_license_reset_page,
                external_link::external_link_open,
                update_download_start,
                update_download_status,
                update_download_cancel,
                update_installer_open,
                officekit_api_token,
                officekit_api_origin,
                file_intake_pending,
                file_intake_ack,
                workspace_native::dropped_file_take,
                workspace_native::file_selection_open,
                invoice_native::invoice_library_reconnect,
                workspace_native::media_toolkit_drop_set_enabled,
                workspace_native::media_clipboard_hotkey_set_enabled,
                workspace_native::media_clipboard_revision,
                workspace_native::media_finder_action_status,
                workspace_native::media_finder_action_install,
                workspace_native::media_finder_action_remove,
                workspace_native::finder_open_in_status,
                workspace_native::finder_open_in_set,
                crash_restart::crash_restart_status,
                crash_restart::crash_restart_set,
                intro_film::intro_film_open,
                intro_film::intro_film_shot,
                intro_film::intro_film_show,
                intro_film::intro_film_covered,
                intro_film::intro_film_end,
                crash_restart::crash_notice_pending,
                crash_restart::crash_notice_dismiss,
                workspace_native::media_folder_watch_open,
                workspace_native::media_handoff_capabilities,
                workspace_native::media_handoff_open,
                workspace_native::file_job_reveal,
                agent_settings::agent_helper_status,
                agent_settings::agent_settings_read,
                agent_settings::agent_settings_write,
                agent_settings::agent_choose_folders,
                agent_settings::agent_reveal_output,
                agent_settings::agent_skill_status,
                agent_settings::agent_skill_install,
                workspace_native::pdf_signing_provider_open,
                workspace_native::storage_scan_start,
                workspace_native::storage_cleanup_apply,
                workspace_native::trash_restore_confirm,
                workspace_native::trash_restore_apply,
                workspace_native::trash_record_forget,
                workspace_native::trash_restore_reveal,
                workspace_native::storage_permissions_open,
                workspace_native::application_icons,
                workspace_native::storage_scan_folder,
                workspace_native::storage_reveal,
                workspace_native::application_scan_start,
                workspace_native::application_removal_apply,
                workspace_native::application_reveal,
                workspace_native::application_uninstaller_open,
                workspace_native::startup_item_set,
                workspace_native::security_settings_open,
                storage_auto::storage_settings_get,
                storage_auto::storage_settings_set,
                storage_auto::storage_skip_folder_add,
                storage_auto::storage_auto_status,
                storage_auto::storage_auto_badge_clear,
                storage_auto::storage_trash_empty,
                workspace_native::file_output_choose,
                workspace_native::result_copy_text,
                workspace_native::result_copy_image,
                workspace_native::result_save,
                workspace_native::result_reveal,
                workspace_native::officekit_quit,
                workspace_native::quick_access_recording,
                workspace_native::tray_stats_update,
                workspace_native::menu_drawers_update,
                workspace_native::menu_drawers_remove,
                menu_stats::menu_stats_status,
                network_reach::network_reach,
                menu_stats::menu_stats_adopt_legacy,
                system_sensors::system_sensor_metrics,
                color_sampler::color_sample_screen,
                remove_background::remove_background_status,
                remove_background::remove_background_analyze,
                remove_background::remove_background_apply,
                system_hardware::system_hardware_metrics,
                app_settings::app_settings_status,
                app_settings::app_settings_save,
                native_glass::glass_place,
                native_glass::window_glass_place,
                meeting_calendar::calendar_permission_status,
                meeting_calendar::calendar_permission_request,
                launcher_apps::list_installed_apps,
                global_clipboard::launcher_recent_tools,
                launcher_widgets::home_weather,
                global_clipboard::global_panel_set_dictations,
                license_status,
                license_activate,
                license_deactivate,
                license_check_now,
                support_ticket_submit,
                support_ticket_updates,
                support_ticket_list,
                license_state,
                dictation_model_status,
                dictation_model_inventory,
                dictation_model_delete,
                dictation_model_select,
                dictation_set_translation_mode,
                dictation_set_spoken_language,
                dictation_set_vocabulary,
                dictation_set_context_options,
                dictation_set_streaming_commit,
                dictation_set_mic_ready,
                dictation_set_raw_audio,
                raw_audio_status,
                raw_audio_clear,
                raw_audio_show,
                dictation_set_llm_polish,
                dictation_polish_available,
                meeting_notes_summarize,
                dictation_prepare_model,
                dictation_microphone_permission,
                dictation_request_microphone_permission,
                dictation_open_permission_settings,
                dictation_accessibility_permission,
                dictation_request_accessibility_permission,
                dictation_capture_start,
                dictation_capture_stop,
                dictation_transcribe_audio_file,
                dictation_transcription_stop,
                quick_access_transcribe,
                coach_workspace::coach_workspace_snapshot,
                coach_workspace::coach_workspace_corrected_text,
                coach_workspace::coach_workspace_dismiss,
                coach_workspace::coach_workspace_done,
                coach_workspace::coach_workspace_clear,
                coach_workspace::coach_workspace_open_apple_intelligence,
                speech_coach::speech_coach_status,
                speech_coach::speech_coach_configure,
                speech_coach::speech_coach_set_enabled,
                speech_coach::speech_coach_set_paused,
                speech_coach::speech_coach_notes,
                coach_rules::speech_coach_rules,
                speech_coach::speech_coach_record_session,
                speech_coach::speech_coach_clear_notes,
                speech_coach::speech_coach_dismiss_pattern,
                speech_coach::speech_coach_set_pattern_dismissed,
                speech_coach::speech_coach_set_pattern_useful,
                dictation_hotkey_status,
                dictation_hotkey_configure,
                dictation_hotkey_configure_custom,
                dictation_hotkey_enable,
                dictation_hotkey_disable,
                dictation_paste_text,
                dictation_cleanup_and_paste,
                dictation_meeting_record_start,
                dictation_meeting_record_stop,
                dictation_meeting_status,
                dictation_meeting_restart_source,
                dictation_meeting_interrupted,
                dictation_meeting_finish_interrupted,
                dictation_meeting_delete_recording,
                dictation_screen_recording_permission,
                dictation_request_screen_recording_permission,
                global_desktop::global_desktop_status,
                global_desktop::global_desktop_configure,
                global_desktop::global_desktop_refresh,
                global_desktop::global_desktop_default_shortcuts,
                screenshot_shortcut_configure,
                screenshot_capture,
                capture_bar::runtime::capture_bar_settings,
                capture_bar::runtime::capture_bar_settings_save,
                capture_bar::runtime::capture_bar_screenshot_folder,
                capture_bar::runtime::capture_bar_owns_clipboard,
                quick_controls_status,
                quick_controls_set_tool,
                quick_controls_set_hud_position,
                quick_controls_disable_all,
                quick_controls_pause_all,
                quick_controls_resume_all,
                quick_controls_open_settings,
                quick_controls_open_setting,
                release_feed_fetch,
                app_version,
                quick_controls_open_whats_new,
                quick_controls_quit,
                update_install_and_restart,
                update_install_outcome,
                meeting_result::meeting_result_show,
                meeting_result::meeting_result_close,
                meeting_result::meeting_result_get,
                meeting_result::meeting_result_action
            ],
        )))
    } else {
        builder.invoke_handler(restrict_companion_invoke(license_guarded(
            guard_gate,
            tauri::generate_handler![
                window_snap,
                window_snap_set_edge_enabled,
                backend_state,
                backend_prewarm,
                open_network_settings,
                open_cloudflare_speed_test,
                open_checkout_page,
                open_license_reset_page,
                external_link::external_link_open,
                update_download_start,
                update_download_status,
                update_download_cancel,
                update_installer_open,
                officekit_api_token,
                officekit_api_origin,
                file_intake_pending,
                file_intake_ack,
                workspace_native::dropped_file_take,
                workspace_native::file_selection_open,
                invoice_native::invoice_library_reconnect,
                workspace_native::media_toolkit_drop_set_enabled,
                workspace_native::media_clipboard_hotkey_set_enabled,
                workspace_native::media_clipboard_revision,
                workspace_native::media_finder_action_status,
                workspace_native::media_finder_action_install,
                workspace_native::media_finder_action_remove,
                workspace_native::finder_open_in_status,
                workspace_native::finder_open_in_set,
                crash_restart::crash_restart_status,
                crash_restart::crash_restart_set,
                intro_film::intro_film_open,
                intro_film::intro_film_shot,
                intro_film::intro_film_show,
                intro_film::intro_film_covered,
                intro_film::intro_film_end,
                crash_restart::crash_notice_pending,
                crash_restart::crash_notice_dismiss,
                workspace_native::media_folder_watch_open,
                workspace_native::media_handoff_capabilities,
                workspace_native::media_handoff_open,
                workspace_native::file_job_reveal,
                agent_settings::agent_helper_status,
                agent_settings::agent_settings_read,
                agent_settings::agent_settings_write,
                agent_settings::agent_choose_folders,
                agent_settings::agent_reveal_output,
                agent_settings::agent_skill_status,
                agent_settings::agent_skill_install,
                workspace_native::pdf_signing_provider_open,
                workspace_native::storage_scan_start,
                workspace_native::storage_cleanup_apply,
                workspace_native::trash_restore_confirm,
                workspace_native::trash_restore_apply,
                workspace_native::trash_record_forget,
                workspace_native::trash_restore_reveal,
                workspace_native::storage_permissions_open,
                workspace_native::application_icons,
                workspace_native::storage_scan_folder,
                workspace_native::storage_reveal,
                workspace_native::application_scan_start,
                workspace_native::application_removal_apply,
                workspace_native::application_reveal,
                workspace_native::application_uninstaller_open,
                workspace_native::startup_item_set,
                workspace_native::security_settings_open,
                storage_auto::storage_settings_get,
                storage_auto::storage_settings_set,
                storage_auto::storage_skip_folder_add,
                storage_auto::storage_auto_status,
                storage_auto::storage_auto_badge_clear,
                storage_auto::storage_trash_empty,
                workspace_native::file_output_choose,
                workspace_native::result_copy_text,
                workspace_native::result_copy_image,
                workspace_native::result_save,
                workspace_native::result_reveal,
                workspace_native::officekit_quit,
                workspace_native::quick_access_recording,
                workspace_native::tray_stats_update,
                workspace_native::menu_drawers_update,
                workspace_native::menu_drawers_remove,
                menu_stats::menu_stats_status,
                network_reach::network_reach,
                menu_stats::menu_stats_adopt_legacy,
                system_sensors::system_sensor_metrics,
                color_sampler::color_sample_screen,
                remove_background::remove_background_status,
                remove_background::remove_background_analyze,
                remove_background::remove_background_apply,
                system_hardware::system_hardware_metrics,
                app_settings::app_settings_status,
                app_settings::app_settings_save,
                native_glass::glass_place,
                native_glass::window_glass_place,
                meeting_calendar::calendar_permission_status,
                meeting_calendar::calendar_permission_request,
                launcher_apps::list_installed_apps,
                global_clipboard::launcher_recent_tools,
                launcher_widgets::home_weather,
                global_clipboard::global_panel_set_dictations,
                license_status,
                license_activate,
                license_deactivate,
                license_check_now,
                support_ticket_submit,
                support_ticket_updates,
                support_ticket_list,
                license_state,
                screenshot_shortcut_configure,
                screenshot_capture,
                capture_bar::runtime::capture_bar_settings,
                capture_bar::runtime::capture_bar_settings_save,
                capture_bar::runtime::capture_bar_screenshot_folder,
                capture_bar::runtime::capture_bar_owns_clipboard,
                ergonomics::ergonomics_quick_controls_status,
                ergonomics::ergonomics_quick_controls_set_enabled,
                quick_controls_status,
                quick_controls_set_tool,
                quick_controls_set_hud_position,
                quick_controls_disable_all,
                quick_controls_pause_all,
                quick_controls_resume_all,
                quick_controls_open_settings,
                quick_controls_open_setting,
                release_feed_fetch,
                app_version,
                quick_controls_open_whats_new,
                quick_controls_quit,
                update_install_and_restart,
                update_install_outcome,
                meeting_result::meeting_result_show,
                meeting_result::meeting_result_close,
                meeting_result::meeting_result_get,
                meeting_result::meeting_result_action
            ],
        )))
    };
    builder
        .build(tauri::generate_context!())
        .expect("error while building OfficeKit Tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let RunEvent::Opened { urls } = &event {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let paths = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .collect::<Vec<_>>();
                if !paths.is_empty() {
                    open_files_from_finder(app, paths);
                }
            }
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen {
                has_visible_windows,
                ..
            } = &event
            {
                if should_show_main_window_after_reopen(
                    *has_visible_windows,
                    ergonomics::companion_hid_recently()
                        || ergonomics::companion_visible(app)
                        || coach_workspace::closed_recently(),
                ) {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
            if matches!(event, RunEvent::Exit) {
                if let Some(coach) = app.try_state::<speech_coach::CoachRuntime>() {
                    let _ = speech_coach::finish_standalone_session_for_runtime(&coach);
                }
                ergonomics::shutdown(app);
                headphone_motion::shutdown();
                global_desktop::shutdown();
                stop_dictation(app);
                if let Some(python) = app.try_state::<LicensePushClient>() {
                    python.0.quit();
                    agent_session::withdraw(&app.state::<AgentToken>().0);
                }
                crash_restart::shutdown();
            }
        });
}

fn dictation_commands_enabled(profile: &str) -> bool {
    matches!(profile, "development" | "private-beta")
}

/// Push-to-talk is a paid feature: when the licence leaves Active (expired, revoked, removed,
/// locked) the shell turns the shortcut off itself, since the webview's `dictation_hotkey_disable`
/// is refused once the gate is locked. `Checking` is startup, when nothing is on yet.
fn licence_lapse_stops_dictation(state: LockState, dev_unlock: bool) -> bool {
    !dev_unlock && !matches!(state, LockState::Active | LockState::Checking)
}

fn restrict_companion_invoke<F>(
    handler: F,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static
where
    F: Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
{
    move |invoke| {
        if ergonomics_access::command_allowed(
            invoke.message.webview_ref().label(),
            invoke.message.command(),
            env!("OFFICEKIT_RELEASE_PROFILE"),
        ) {
            handler(invoke)
        } else {
            invoke
                .resolver
                .reject("This window cannot perform that action.");
            true
        }
    }
}

#[cfg(test)]
mod tests {
    use super::battery_in_power_report;

    // Opening a file with OfficeKit from Finder while it is not running: macOS sends the file before
    // startup has stored the backend address. Reading it then panicked inside a macOS callback, which
    // cannot unwind, so the app aborted ("state() called before manage()" in panic.log).
    #[test]
    fn a_file_opened_before_startup_finishes_waits_instead_of_aborting() {
        use tauri::Manager;
        let app = tauri::test::mock_builder()
            .manage(super::PendingOpenedFiles::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("mock app");
        let file = std::path::PathBuf::from("/tmp/opened-before-startup.pdf");
        super::open_files_from_finder(app.handle(), vec![file.clone()]);
        assert_eq!(
            app.state::<super::PendingOpenedFiles>().take(),
            vec![file],
            "the file is kept for when the backend is ready"
        );
        assert!(
            app.state::<super::PendingOpenedFiles>().take().is_empty(),
            "taking empties the queue"
        );
    }

    #[test]
    fn files_waiting_for_startup_are_bounded() {
        let pending = super::PendingOpenedFiles::default();
        let many = (0..super::MAX_PENDING_OPENED_FILES + 5)
            .map(|index| std::path::PathBuf::from(format!("/tmp/f{index}")))
            .collect::<Vec<_>>();
        pending.push(many);
        assert_eq!(pending.take().len(), super::MAX_PENDING_OPENED_FILES);
    }

    #[test]
    fn a_power_report_with_an_internal_battery_means_a_laptop() {
        assert!(battery_in_power_report(
            "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1) 80%; discharging"
        ));
        assert!(!battery_in_power_report("Now drawing from 'AC Power'\n"));
        assert!(!battery_in_power_report(""));
    }

    use super::{
        cleanup_dictation_text, dictation_accessibility_status_for,
        dictation_microphone_status_for, dictation_permission_settings_url, health_request,
        health_response_is_accepted, startup_event_is_failure, with_capture_numbers, CommandEvent,
        TerminatedPayload,
    };
    use crate::dictation::MicrophonePermission;
    use crate::dictation_quality;

    #[test]
    fn the_overlay_names_the_input_when_no_sound_arrived() {
        assert_eq!(
            super::overlay_stop_failure_text(
                "No audio was captured; please try again",
                false,
                Some("AirPods Pro")
            )
            .as_deref(),
            Some("No sound from “AirPods Pro” · check System Settings › Sound › Input")
        );
        assert_eq!(
            super::overlay_stop_failure_text(
                crate::dictation::audio_input_error_message(
                    crate::dictation::AudioInputError::Empty
                ),
                false,
                None
            )
            .as_deref(),
            Some("No sound from the microphone · check System Settings › Sound › Input")
        );
    }

    #[test]
    fn the_overlay_says_only_silence_just_when_the_capture_was_digitally_silent() {
        let no_speech = "No speech was recognized. Check the microphone and try speaking again.";
        assert_eq!(
            super::overlay_stop_failure_text(no_speech, true, Some("MacBook Pro Microphone"))
                .as_deref(),
            Some("Only silence from “MacBook Pro Microphone” · check System Settings › Sound › Input")
        );
        // Sound arrived but no words: the existing message, whole, without the capture numbers.
        let with_numbers =
            format!("{no_speech} Recorded 6.0 s, speech found 0.0 s, loudest level -58 dB.");
        assert_eq!(
            super::overlay_stop_failure_text(&with_numbers, false, Some("MacBook Pro Microphone"))
                .as_deref(),
            Some(no_speech)
        );
    }

    #[test]
    fn the_overlay_stays_quiet_when_nothing_was_recording_and_keeps_other_errors_short() {
        assert_eq!(
            super::overlay_stop_failure_text("Dictation is not recording", false, Some("Mic")),
            None
        );
        let long = super::overlay_stop_failure_text(&"x".repeat(300), false, None).unwrap();
        assert_eq!(long.chars().count(), 100);
    }

    #[test]
    fn a_dead_microphone_is_named_on_the_overlay_while_the_key_is_held() {
        use crate::dictation::MicStartFailure;
        assert_eq!(
            super::mic_start_failure_text(MicStartFailure::NoSound, Some("AirPods Pro")),
            "No sound from “AirPods Pro” · check System Settings › Sound › Input"
        );
        assert_eq!(
            super::mic_start_failure_text(MicStartFailure::OnlySilence, None),
            "Only silence from the microphone · check System Settings › Sound › Input"
        );
        // The same approved wording as a failed stop, from one place.
        assert_eq!(
            super::overlay_stop_failure_text(
                super::NO_AUDIO_CAPTURED_MESSAGE,
                false,
                Some("AirPods Pro")
            )
            .as_deref(),
            Some(
                super::mic_start_failure_text(MicStartFailure::NoSound, Some("AirPods Pro"))
                    .as_str()
            )
        );
        // The history files the early failure as a capture problem, like a failed stop.
        assert_eq!(
            super::attempt_failure_kind(super::NO_AUDIO_CAPTURED_MESSAGE),
            "capture-error"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_failed_stop_reads_the_silence_before_the_payload_takes_the_capture() {
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        let no_speech = super::NO_SPEECH_MESSAGE;
        for (level_db, expected) in [
            (
                None,
                "Only silence from “Mic” · check System Settings › Sound › Input",
            ),
            (Some(-58.0), no_speech),
        ] {
            current.last_failure_capture = Some(dictation_quality::CaptureStats {
                recorded_seconds: 6.0,
                speech_seconds: 0.0,
                had_speech: false,
                level_db,
            });
            let (text, payload) = super::stop_failure_report(&mut current, no_speech, Some("Mic"));
            assert_eq!(text.as_deref(), Some(expected));
            assert_eq!(payload["capture"]["recorded_seconds"], 6.0);
            assert!(current.last_failure_capture.is_none());
        }
        // No capture numbers at all is not "silence".
        let (text, _) = super::stop_failure_report(&mut current, no_speech, Some("Mic"));
        assert_eq!(text.as_deref(), Some(no_speech));
    }

    #[cfg(target_os = "macos")]
    fn fake_model_folder(directory: &std::path::Path, folders: &[&str], files: &[&str]) {
        for folder in folders {
            std::fs::create_dir_all(directory.join(folder)).unwrap();
        }
        for file in files {
            std::fs::write(directory.join(file), [0u8; 1024]).unwrap();
        }
    }

    #[cfg(target_os = "macos")]
    fn fake_parakeet(home: &std::path::Path, model: super::DictationModel) {
        fake_model_folder(
            &super::model_cache_directory(home, model),
            &[
                "Preprocessor.mlmodelc",
                "Encoder.mlmodelc",
                "Decoder.mlmodelc",
                model.joint_model(),
            ],
            &["parakeet_vocab.json"],
        );
    }

    /// A TinyASR pack as the checks see it: its file, at its pinned size, taking no disk space.
    #[cfg(target_os = "macos")]
    fn fake_tiny_pack(home: &std::path::Path, language: &str) -> std::path::PathBuf {
        let folder = super::DictationModel::TinyAsr
            .files_directory(home, Some(language))
            .expect("a pack has the language");
        std::fs::create_dir_all(&folder).unwrap();
        let file = &crate::tiny_asr::pack_for(language).unwrap().files.files[0];
        std::fs::File::create(folder.join(file.local))
            .and_then(|created| created.set_len(file.size))
            .unwrap();
        folder
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn each_tinyasr_pack_is_its_own_downloaded_model() {
        use super::{model_files_present_for, DictationModel::TinyAsr};
        let home = std::env::temp_dir().join(format!("tinyasr-home-{}", uuid::Uuid::new_v4()));
        let installed = || -> Vec<_> {
            super::inventory_for_home(&home)
                .into_iter()
                .filter(|entry| entry.state == super::ModelState::Installed)
                .map(|entry| (entry.model_id, entry.model, entry.size_bytes))
                .collect()
        };
        assert!(installed().is_empty());
        assert_eq!(TinyAsr.files_directory(&home, None), None);
        assert_eq!(TinyAsr.files_directory(&home, Some("xx")), None);
        let tamil = fake_tiny_pack(&home, "ta");
        assert!(tamil.ends_with("OfficeKit/Models/tinyasr/ta-te-kn-ml"));
        assert_eq!(
            TinyAsr.files_directory(&home, Some("te")),
            Some(tamil.clone())
        );
        assert!(model_files_present_for(&tamil, TinyAsr));
        // The folder that holds the packs is no model, and neither is a pack cut short.
        assert!(!model_files_present_for(tamil.parent().unwrap(), TinyAsr));
        assert_eq!(
            installed(),
            [(
                "tinyasr:ta-te-kn-ml",
                "TinyASR · Tamil, Telugu, Kannada, Malayalam",
                crate::tiny_asr::pack_for("ta").unwrap().files.total_bytes()
            )]
        );
        let hindi = fake_tiny_pack(&home, "hi");
        assert_eq!(installed().len(), 2);
        std::fs::write(hindi.join("hi-mr-ur.tzf.gz"), b"half").unwrap();
        assert_eq!(installed().len(), 1);
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_tinyasr_language_in_another_pack_is_a_model_switch_and_one_in_the_same_pack_is_not() {
        use super::{change_spoken_language, DictationModel, HotkeyState, ModelState};
        let home = tiny_home();
        fake_tiny_pack(&home, "hi");
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        let change = |current: &mut super::DictationRuntimeState, language: &str| {
            change_spoken_language(current, Some(language.into()), Some(&home), false)
        };
        current.model = DictationModel::TinyAsr;
        current.model_state = ModelState::NotInstalled;
        let message =
            |current: &super::DictationRuntimeState| super::current_model_status(current).message;
        assert_eq!(message(&current), super::CHOOSE_LANGUAGE);
        assert_eq!(change(&mut current, "ta"), Ok(()));
        assert_ne!(message(&current), super::CHOOSE_LANGUAGE);
        assert_eq!(current.model_state, ModelState::NotInstalled);

        // Telugu is in Tamil's pack: nothing else changes, even with the shortcut on.
        let tamil = unloaded_engine();
        current.engine = Some(tamil.clone());
        current.model_state = ModelState::Ready;
        current.hotkey_state = HotkeyState::Ready;
        assert_eq!(change(&mut current, "te"), Ok(()));
        assert_eq!(current.model_state, ModelState::Ready);
        let kept = current.engine.as_ref().expect("the engine stays");
        assert!(std::sync::Arc::ptr_eq(kept, &tamil));
        // Hindi is another file: refused while the shortcut is on, a download runs, or a stopped
        // recording still needs Tamil's.
        assert!(change(&mut current, "hi").is_err());
        current.hotkey_state = HotkeyState::Disabled;
        current.model_state = ModelState::Preparing;
        assert!(change(&mut current, "hi").is_err());
        current.model_state = ModelState::Ready;
        // Tamil is in the pack of Telugu, but words still waiting would be heard as the wrong one.
        for language in ["hi", "ta"] {
            assert_eq!(
                change_spoken_language(&mut current, Some(language.into()), Some(&home), true),
                Err(super::STILL_TRANSCRIBING.into())
            );
        }
        assert_eq!(
            change_spoken_language(&mut current, Some("te".into()), Some(&home), true),
            Ok(()),
            "the same language is no change"
        );
        assert_eq!(current.spoken_language.as_deref(), Some("te"));
        assert!(current.engine.is_some());
        // Tamil's engine cannot hear Hindi, so it goes, and the state is that of Hindi's pack.
        assert_eq!(change(&mut current, "hi"), Ok(()));
        assert!(current.engine.is_none());
        assert_eq!(current.model_state, ModelState::Installed);
        assert_eq!(change(&mut current, "ko"), Ok(()));
        assert_eq!(current.model_state, ModelState::NotInstalled);

        // Every other model hears all its languages with the files it has.
        current.model = DictationModel::WhisperSmall;
        current.model_state = ModelState::Ready;
        current.hotkey_state = HotkeyState::Ready;
        assert_eq!(
            change_spoken_language(&mut current, Some("ta".into()), Some(&home), true),
            Err(super::STILL_TRANSCRIBING.into())
        );
        assert_eq!(current.spoken_language.as_deref(), Some("ko"));
        assert_eq!(change(&mut current, "ta"), Ok(()));
        assert_eq!(current.model_state, ModelState::Ready);
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn translation_is_not_changed_while_a_stopped_recording_is_being_transcribed() {
        use super::{change_translation_mode, DictationModel};
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        current.model = DictationModel::WhisperMedium;
        assert_eq!(
            change_translation_mode(&mut current, true, true),
            Err(super::STILL_TRANSCRIBING.into())
        );
        assert!(!current.translate_to_english);
        assert_eq!(change_translation_mode(&mut current, false, true), Ok(()));
        assert_eq!(change_translation_mode(&mut current, true, false), Ok(()));
        assert!(current.translate_to_english);
        assert!(change_translation_mode(&mut current, false, true).is_err());
    }

    /// A home folder of the test's own. macOS reaches the temporary folder through a symlink, and
    /// removal refuses any path with one in it.
    #[cfg(target_os = "macos")]
    fn tiny_home() -> std::path::PathBuf {
        let home = std::env::temp_dir().join(format!("tinyasr-home-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::canonicalize(home).unwrap()
    }

    #[cfg(target_os = "macos")]
    fn unloaded_engine(
    ) -> std::sync::Arc<std::sync::Mutex<super::speech_model::SpeechModel<super::DictationEngine>>>
    {
        std::sync::Arc::new(std::sync::Mutex::new(
            super::speech_model::SpeechModel::deferred(|| Err("not loaded in this test".into())),
        ))
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn removing_one_tinyasr_pack_leaves_the_others_and_the_one_in_use_is_kept_while_needed() {
        use super::{remove_speech_model, DictationModel, HotkeyState, ModelState};
        let home = tiny_home();
        let (tamil, hindi) = (fake_tiny_pack(&home, "ta"), fake_tiny_pack(&home, "hi"));
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        current.model = DictationModel::TinyAsr;
        current.spoken_language = Some("ta".into());
        current.model_state = ModelState::Ready;
        current.engine = Some(unloaded_engine());
        current.hotkey_state = HotkeyState::Ready;

        // The model as a whole is no entry, and neither is a pack that does not exist.
        for id in ["tinyasr", "tinyasr:xx", ""] {
            assert!(remove_speech_model(&mut current, &home, id, false).is_err());
        }
        // The pack in use stays while the shortcut is on or its words are being transcribed.
        let in_use = "tinyasr:ta-te-kn-ml";
        assert!(remove_speech_model(&mut current, &home, in_use, false).is_err());
        current.hotkey_state = HotkeyState::Disabled;
        assert_eq!(
            remove_speech_model(&mut current, &home, in_use, true),
            Err(super::STILL_TRANSCRIBING.into())
        );
        assert!(tamil.exists() && hindi.exists());

        // Another pack goes at any time, and touches nothing of the one in use.
        current.hotkey_state = HotkeyState::Ready;
        assert_eq!(
            remove_speech_model(&mut current, &home, "tinyasr:hi-mr-ur", true),
            Ok(())
        );
        assert!(tamil.exists() && !hindi.exists());
        assert!(current.engine.is_some());
        assert_eq!(current.model_state, ModelState::Ready);

        current.hotkey_state = HotkeyState::Disabled;
        assert_eq!(
            remove_speech_model(&mut current, &home, in_use, false),
            Ok(())
        );
        assert!(!tamil.exists());
        assert!(current.engine.is_none());
        assert_eq!(current.model_state, ModelState::NotInstalled);
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn every_tinyasr_language_can_be_chosen_and_an_unknown_one_cannot() {
        for pack in crate::tiny_asr::PACKS {
            for (language, _) in pack.languages {
                assert_eq!(
                    super::spoken_language_choice(language.to_string()),
                    Ok(Some(language.to_string()))
                );
            }
        }
        assert_eq!(super::spoken_language_choice("auto".into()), Ok(None));
        assert!(super::spoken_language_choice("tlh".into()).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn tinyasr_is_not_prepared_without_a_language() {
        use super::{begin_prepare, DictationModel, ModelState};
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        current.model = DictationModel::TinyAsr;
        current.model_state = ModelState::NotInstalled;
        assert_eq!(
            begin_prepare(&mut current).err().as_deref(),
            Some(super::CHOOSE_LANGUAGE)
        );
        assert_eq!(current.model_state, ModelState::NotInstalled);
        current.spoken_language = Some("ta".into());
        assert!(matches!(begin_prepare(&mut current), Ok(None)));
        assert_eq!(current.model_state, ModelState::Preparing);
        // Asked again while it runs, it answers instead of starting a second download.
        assert!(matches!(begin_prepare(&mut current), Ok(Some(_))));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_model_is_not_switched_while_a_stopped_recording_is_being_transcribed() {
        use super::{select_speech_model, DictationModel};
        let home = tiny_home();
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        current.model = DictationModel::WhisperSmall;
        current.model_state = super::ModelState::Ready;
        current.engine = Some(unloaded_engine());
        let other = DictationModel::TinyAsr;
        assert_eq!(
            select_speech_model(&mut current, other, Some(&home), true),
            Err(super::STILL_TRANSCRIBING.into())
        );
        assert!(current.engine.is_some());
        // The model already in use is no switch.
        assert_eq!(
            select_speech_model(&mut current, DictationModel::WhisperSmall, None, true),
            Ok(())
        );
        assert_eq!(
            select_speech_model(&mut current, other, Some(&home), false),
            Ok(())
        );
        assert_eq!(current.model, other);
        assert!(current.engine.is_none());
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn removing_a_nested_model_folder_takes_its_empty_parents_and_nothing_else() {
        use super::{model_cache_directory, remove_model_folder, DictationModel};
        let base = std::env::temp_dir().join(format!(
            "officekit-nested-model-removal-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).expect("test folder");
        // The temporary folder is reached through a symlink on macOS, and removal refuses
        // any path with one in it.
        let base = std::fs::canonicalize(&base).expect("real test folder");
        let root = base.join("Models");
        let nemotron = model_cache_directory(&base, DictationModel::Nemotron35Asr);
        let nemotron = root.join(
            nemotron
                .strip_prefix(base.join("Library/Application Support/FluidAudio/Models"))
                .expect("a folder under the model cache"),
        );
        assert_eq!(
            nemotron,
            root.join("nemotron-multilingual/multilingual/2240ms")
        );
        let neighbour = root.join("sensevoice-small");
        std::fs::create_dir_all(nemotron.join("encoder_v2.mlmodelc")).expect("model folder");
        std::fs::write(nemotron.join("metadata.json"), b"{}").expect("model file");
        std::fs::create_dir_all(&neighbour).expect("neighbour");

        // The model, and the two folders that held only it, go. The cache and its other
        // models stay.
        assert_eq!(remove_model_folder(&root, &nemotron), Ok(()));
        assert!(!root.join("nemotron-multilingual").exists());
        assert!(neighbour.is_dir());
        assert!(root.is_dir());
        // Removing it again is not an error.
        assert_eq!(remove_model_folder(&root, &nemotron), Ok(()));

        // A parent that still holds something else is kept.
        std::fs::create_dir_all(&nemotron).expect("model folder");
        let other_tier = root.join("nemotron-multilingual/multilingual/1120ms");
        std::fs::create_dir_all(&other_tier).expect("another folder");
        assert_eq!(remove_model_folder(&root, &nemotron), Ok(()));
        assert!(!nemotron.exists());
        assert!(other_tier.is_dir());

        // A top-level model folder never takes the cache root with it, even when it was the
        // last thing there.
        std::fs::remove_dir_all(root.join("nemotron-multilingual")).expect("clear");
        assert_eq!(remove_model_folder(&root, &neighbour), Ok(()));
        assert!(root.is_dir());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn each_model_takes_only_the_spoken_languages_it_has() {
        use super::{spoken_language_allowed, DictationModel};
        for model in DictationModel::ALL {
            assert_eq!(
                spoken_language_allowed(model, None),
                Ok(()),
                "{}",
                model.id()
            );
            let takes_tamil = spoken_language_allowed(model, Some("ta")).is_ok();
            assert_eq!(
                takes_tamil,
                model.whisper_variant().is_some() || model == DictationModel::TinyAsr,
                "{}",
                model.id()
            );
            let takes_japanese = spoken_language_allowed(model, Some("ja")).is_ok();
            assert_eq!(
                takes_japanese,
                model.whisper_variant().is_some()
                    || model == DictationModel::SenseVoiceSmall
                    || model == DictationModel::Nemotron35Asr
                    || model == DictationModel::TinyAsr,
                "{}",
                model.id()
            );
            // Only SenseVoice and TinyASR are told Cantonese.
            assert_eq!(
                spoken_language_allowed(model, Some("yue")).is_ok(),
                matches!(
                    model,
                    DictationModel::SenseVoiceSmall | DictationModel::TinyAsr
                ),
                "{}",
                model.id()
            );
        }
        // Nemotron takes its own languages, by code or by locale, and nothing else.
        for language in ["vi", "uk", "et", "en-GB", "pt-PT", "ja-JP"] {
            assert!(
                spoken_language_allowed(DictationModel::Nemotron35Asr, Some(language)).is_ok(),
                "{language}"
            );
            assert!(spoken_language_allowed(DictationModel::WhisperSmall, Some(language)).is_err());
        }
        for language in ["ta", "th", "el", "el-GR", "auto", ""] {
            assert_eq!(
                spoken_language_allowed(DictationModel::Nemotron35Asr, Some(language)),
                Err(
                    "Nemotron 3.5 does not take that language. Choose another, or Auto-detect"
                        .to_string()
                ),
                "{language}"
            );
        }
        for language in crate::dictation::SENSEVOICE_LANGUAGES {
            assert!(
                spoken_language_allowed(DictationModel::SenseVoiceSmall, Some(language)).is_ok()
            );
        }
        assert_eq!(
            spoken_language_allowed(DictationModel::SenseVoiceSmall, Some("ta")),
            Err(
                "SenseVoice takes Mandarin, Cantonese, English, Japanese or Korean, or Auto-detect"
                    .to_string()
            )
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_dictionary_model_is_listed_after_parakeet_only_once_it_has_downloaded() {
        use super::DictationModel::{ParakeetUnifiedEn, ParakeetV2, ParakeetV3};
        use crate::dictation;
        let home =
            std::env::temp_dir().join(format!("officekit-inventory-{}", uuid::Uuid::new_v4()));
        let vocabulary = dictation::parakeet_vocabulary_directory(&home);
        let ids = |entries: &[super::DictationModelInventoryEntry]| {
            entries
                .iter()
                .map(|entry| entry.model_id)
                .collect::<Vec<_>>()
        };
        let row = |entries: &[super::DictationModelInventoryEntry], id: &str| {
            entries
                .iter()
                .find(|entry| entry.model_id == id)
                .map(|entry| (entry.size_bytes, entry.removable, entry.also_removes_bytes))
        };
        let speech_ids = ids(&super::inventory_for_home(&home));
        assert!(!speech_ids.contains(&dictation::PARAKEET_VOCABULARY_ID));

        // Parakeet installed, dictionary model still downloading: not listed.
        fake_parakeet(&home, ParakeetV3);
        // A partial download already has bytes on disk.
        fake_model_folder(&vocabulary, &["MelSpectrogram.mlmodelc"], &[]);
        std::fs::write(
            vocabulary.join("MelSpectrogram.mlmodelc/weight.bin"),
            [0u8; 2048],
        )
        .unwrap();
        assert_eq!(ids(&super::inventory_for_home(&home)), speech_ids);
        assert_eq!(
            row(&super::inventory_for_home(&home), "parakeet_v3").map(|r| r.2),
            Some(0)
        );

        // Download complete: one row right after the Parakeet rows, sized from disk (2 KiB
        // weights + 1 KiB vocab.json here), and deleting the only Parakeet model also frees it.
        fake_model_folder(&vocabulary, &["AudioEncoder.mlmodelc"], &["vocab.json"]);
        let listed = super::inventory_for_home(&home);
        assert_eq!(listed.len(), speech_ids.len() + 1);
        assert_eq!(
            ids(&listed)[..4],
            [
                "parakeet_v3",
                "parakeet_v2",
                "parakeet_unified_en",
                dictation::PARAKEET_VOCABULARY_ID
            ]
        );
        let entry = &listed[3];
        assert_eq!(entry.model, "Parakeet dictionary model");
        assert!(matches!(entry.state, super::ModelState::Installed));
        assert_eq!(
            row(&listed, dictation::PARAKEET_VOCABULARY_ID),
            Some((3072, false, 0))
        );
        assert_eq!(row(&listed, "parakeet_v3").map(|r| r.2), Some(3072));
        assert_eq!(row(&listed, "parakeet_v2").map(|r| r.2), Some(0));
        assert!(listed
            .iter()
            .filter(|entry| entry.model_id != dictation::PARAKEET_VOCABULARY_ID)
            .all(|entry| entry.removable
                && (entry.model_id == "parakeet_v3" || entry.also_removes_bytes == 0)));

        // Both Parakeet versions installed: deleting either leaves the other needing it.
        fake_parakeet(&home, ParakeetV2);
        let listed = super::inventory_for_home(&home);
        assert_eq!(row(&listed, "parakeet_v3").map(|r| r.2), Some(0));
        assert_eq!(row(&listed, "parakeet_v2").map(|r| r.2), Some(0));
        assert!(row(&listed, dictation::PARAKEET_VOCABULARY_ID).is_some());

        // Parakeet Unified shares the dictionary model: on its own it is the model whose
        // removal frees it, and beside another Parakeet model neither removal does.
        let unified = super::model_cache_directory(&home, ParakeetUnifiedEn);
        for file in crate::model_download::PARAKEET_UNIFIED_EN.files {
            let path = unified.join(file.local);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::File::create(&path)
                .and_then(|created| created.set_len(file.size))
                .unwrap();
        }
        let listed = super::inventory_for_home(&home);
        assert!(matches!(listed[2].state, super::ModelState::Installed));
        assert_eq!(listed[2].model, "Parakeet Unified · English");
        assert_eq!(row(&listed, "parakeet_unified_en").map(|r| r.2), Some(0));
        for model in [ParakeetV3, ParakeetV2] {
            std::fs::remove_dir_all(super::model_cache_directory(&home, model)).unwrap();
        }
        let listed = super::inventory_for_home(&home);
        assert_eq!(
            row(&listed, "parakeet_unified_en").map(|r| (r.1, r.2)),
            Some((true, 3072))
        );
        assert_eq!(ids(&listed)[3], dictation::PARAKEET_VOCABULARY_ID);

        // A dictionary model left behind with no Parakeet model: not listed, since the note
        // ("Removed with the last Parakeet model") would not be true.
        std::fs::remove_dir_all(&unified).unwrap();
        assert_eq!(ids(&super::inventory_for_home(&home)), speech_ids);

        // It is not a speech model, so it can't be selected or deleted on its own.
        assert!(super::DictationModel::from_id(dictation::PARAKEET_VOCABULARY_ID).is_none());
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[cfg(target_os = "macos")]
    fn recording_runtime(owner: super::CaptureOwner) -> super::DictationRuntime {
        let runtime = super::DictationRuntime::new(None, true);
        {
            let mut current = runtime.0.lock().unwrap();
            current.set_capture_active(true);
            match owner {
                super::CaptureOwner::HeldKey => {
                    current.hotkey_state = crate::dictation::HotkeyState::Recording
                }
                super::CaptureOwner::Tray(generation) => {
                    current.tray_capture_generation = Some(generation)
                }
            }
        }
        runtime
    }

    #[test]
    fn mic_ready_settings_take_only_the_listed_holds() {
        use super::dictation_set_mic_ready;
        for seconds in [3, 10, 60] {
            assert!(
                dictation_set_mic_ready(true, seconds).is_err(),
                "{seconds} s is refused"
            );
        }
        let taken = dictation_set_mic_ready(false, 0).expect("Close at once is taken");
        assert_eq!(
            taken,
            serde_json::json!({"readySound": false, "keepSeconds": 0})
        );
        let default = dictation_set_mic_ready(false, 2).expect("the 2 s default is taken");
        assert_eq!(
            default,
            serde_json::json!({"readySound": false, "keepSeconds": 2})
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_silent_held_key_capture_ends_now_and_the_later_release_does_nothing() {
        use super::{abandon_silent_capture, CaptureOwner, MicStartFailure};
        use crate::dictation::{transition_hotkey, HotkeyAction, HotkeyEvent, MicSignal};
        for (signal, failure, message) in [
            (
                MicSignal::Waiting,
                MicStartFailure::NoSound,
                super::NO_AUDIO_CAPTURED_MESSAGE,
            ),
            (
                MicSignal::DigitalSilence,
                MicStartFailure::OnlySilence,
                super::MIC_ONLY_SILENCE_MESSAGE,
            ),
        ] {
            let runtime = recording_runtime(CaptureOwner::HeldKey);
            let mut current = runtime.0.lock().unwrap();
            let (reported, history) =
                abandon_silent_capture(&mut current, signal, CaptureOwner::HeldKey)
                    .expect("a silent capture is abandoned");
            assert_eq!(reported, failure);
            assert!(!current.capture_active);
            assert_eq!(current.hotkey_state, crate::dictation::HotkeyState::Ready);
            assert_eq!(history["kind"], "capture-error");
            assert_eq!(history["message"], message);
            assert!(history["capture"].is_null());
            // AC4: releasing the key afterwards starts nothing.
            let release = transition_hotkey(current.hotkey_state, HotkeyEvent::KeyUp);
            assert_eq!(release.state, crate::dictation::HotkeyState::Ready);
            assert_eq!(release.action, HotkeyAction::None);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_live_ended_or_foreign_capture_is_left_alone() {
        use super::{abandon_silent_capture, CaptureOwner};
        use crate::dictation::MicSignal;
        for signal in [MicSignal::Live, MicSignal::NotCapturing] {
            let runtime = recording_runtime(CaptureOwner::HeldKey);
            let mut current = runtime.0.lock().unwrap();
            assert!(abandon_silent_capture(&mut current, signal, CaptureOwner::HeldKey).is_none());
            assert!(current.capture_active);
            assert_eq!(
                current.hotkey_state,
                crate::dictation::HotkeyState::Recording
            );
        }
        // Already released (Processing): the stop path owns it now.
        let runtime = recording_runtime(CaptureOwner::HeldKey);
        let mut current = runtime.0.lock().unwrap();
        current.hotkey_state = crate::dictation::HotkeyState::Processing;
        assert!(
            abandon_silent_capture(&mut current, MicSignal::Waiting, CaptureOwner::HeldKey)
                .is_none()
        );
        assert!(current.capture_active);
        assert_eq!(
            current.hotkey_state,
            crate::dictation::HotkeyState::Processing
        );
        // A held-key capture is never ended by a menu-bar check, and vice versa.
        assert!(
            abandon_silent_capture(&mut current, MicSignal::Waiting, CaptureOwner::Tray(7))
                .is_none()
        );
        let tray = recording_runtime(CaptureOwner::Tray(7));
        let mut tray_state = tray.0.lock().unwrap();
        assert!(
            abandon_silent_capture(&mut tray_state, MicSignal::Waiting, CaptureOwner::Tray(8))
                .is_none()
        );
        assert!(
            abandon_silent_capture(&mut tray_state, MicSignal::Waiting, CaptureOwner::HeldKey)
                .is_none()
        );
        assert!(tray_state.capture_active);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_silent_menu_bar_capture_ends_like_the_held_key() {
        use super::{abandon_silent_capture, CaptureOwner, MicStartFailure};
        use crate::dictation::MicSignal;
        let runtime = recording_runtime(CaptureOwner::Tray(7));
        let mut current = runtime.0.lock().unwrap();
        let (failure, history) =
            abandon_silent_capture(&mut current, MicSignal::Waiting, CaptureOwner::Tray(7))
                .expect("the tray's own silent capture is abandoned");
        assert_eq!(failure, MicStartFailure::NoSound);
        assert_eq!(history["kind"], "capture-error");
        assert!(!current.capture_active);
        assert_eq!(current.tray_capture_generation, None);
    }

    #[test]
    fn the_overlay_input_label_is_cut_cleaned_and_falls_back() {
        assert_eq!(super::overlay_input_label(None), "the microphone");
        assert_eq!(
            super::overlay_input_label(Some("  \n\t ")),
            "the microphone"
        );
        assert_eq!(
            super::overlay_input_label(Some("Mic\u{0}\n One")),
            "“Mic One”"
        );
        assert_eq!(super::OVERLAY_INPUT_NAME_MAX_CHARS, 22);
        let exact = "a".repeat(super::OVERLAY_INPUT_NAME_MAX_CHARS);
        assert_eq!(
            super::overlay_input_label(Some(&exact)),
            format!("“{exact}”")
        );
        let long = super::overlay_input_label(Some(&"é".repeat(60)));
        assert_eq!(
            long,
            format!("“{}…”", "é".repeat(super::OVERLAY_INPUT_NAME_MAX_CHARS))
        );
    }

    #[test]
    fn the_overlay_says_no_microphone_detected_and_keeps_other_messages_short() {
        let none = super::overlay_failure_text(
            "No microphone is connected. Connect a microphone and select it in macOS Sound settings.",
        );
        assert!(none.starts_with("No microphone detected"));
        assert!(none.chars().count() <= 100);
        assert_eq!(
            super::overlay_failure_text("Allow microphone access before recording"),
            "Allow microphone access before recording"
        );
        assert_eq!(
            super::overlay_failure_text(&"x".repeat(300))
                .chars()
                .count(),
            100
        );
    }

    #[test]
    fn listen_in_sets_practice_context_and_preserves_user_coach_settings() {
        let mut settings = crate::speech_coach::CoachSettings::default();
        settings.target_pace_min = 105;
        settings.target_pace_max = 155;
        let updated = super::listen_in_practice_settings(settings);
        assert_eq!(updated.context, crate::speech_coach::CoachContext::Practice);
        assert_eq!(updated.target_pace_min, 105);
        assert_eq!(updated.target_pace_max, 155);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn cached_whisper_validation_rejects_same_size_corruption_and_unsafe_ancestors_without_modification(
    ) {
        let root =
            std::env::temp_dir().join(format!("officekit-integrity-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let directory = root.join("whisper.cpp/medium");
        std::fs::create_dir_all(&directory).unwrap();
        let file = directory.join("model.bin");
        std::fs::write(&file, b"cached").unwrap();
        let expected = super::sha256_file(&file).unwrap();
        assert_eq!(
            super::verified_cached_whisper_file(&root, &directory, "model.bin", 6, &expected)
                .unwrap(),
            file
        );
        std::fs::write(&file, b"broken").unwrap();
        assert!(
            super::verified_cached_whisper_file(&root, &directory, "model.bin", 6, &expected)
                .unwrap_err()
                .contains("integrity")
        );
        assert_eq!(
            std::fs::read(&file).unwrap(),
            b"broken",
            "first use must not delete or replace corrupt weights"
        );
        assert!(
            super::verified_cached_whisper_file(&root, &directory, "model.bin", 7, &expected)
                .is_err()
        );
        assert!(
            super::verified_cached_whisper_file(&root, &directory, "absent.bin", 6, &expected)
                .is_err()
        );
        let alias = root.join("alias");
        std::os::unix::fs::symlink(root.join("whisper.cpp"), &alias).unwrap();
        assert!(super::verified_cached_whisper_file(
            &root,
            &alias.join("medium"),
            "model.bin",
            6,
            &expected
        )
        .unwrap_err()
        .contains("not safe"));
        let linked_file = directory.join("linked.bin");
        std::os::unix::fs::symlink(&file, &linked_file).unwrap();
        assert!(
            super::verified_cached_whisper_file(&root, &directory, "linked.bin", 6, &expected)
                .is_err()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn first_load_failure_stops_the_affected_meeting_without_touching_a_new_or_retrying_model() {
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        let failed = std::sync::Arc::new(std::sync::Mutex::new(
            super::speech_model::SpeechModel::deferred(|| Err("Cached model unavailable".into())),
        ));
        assert!(failed.lock().unwrap().get_or_load().is_err());
        current.engine = Some(failed.clone());
        current.model_state = super::ModelState::Installed;
        current.meeting_recording = true;
        current.set_capture_active(true);
        current.meeting_stop_tx = Some(std::sync::mpsc::channel().0);
        assert_eq!(
            super::mark_speech_model_failed(&mut current, &failed),
            Some(true)
        );
        assert_eq!(current.model_state, super::ModelState::Failed);
        assert!(!current.meeting_recording);
        assert!(!current.capture_active);
        assert!(current.meeting_stop_tx.is_none());
        assert_eq!(
            super::mark_speech_model_failed(&mut current, &failed),
            None,
            "report a retained failure once"
        );
        let replacement = std::sync::Arc::new(std::sync::Mutex::new(
            super::speech_model::SpeechModel::deferred(|| Err("Another slot".into())),
        ));
        current.engine = Some(replacement.clone());
        current.model_state = super::ModelState::Installed;
        assert_eq!(
            super::mark_speech_model_failed(&mut current, &failed),
            None,
            "old failures cannot affect a switched model"
        );
        current.model_state = super::ModelState::Preparing;
        assert_eq!(
            super::mark_speech_model_failed(&mut current, &replacement),
            None,
            "an explicit retry owns its state"
        );
        current.model_state = super::ModelState::Installed;
        assert_eq!(
            super::mark_speech_model_failed(&mut current, &replacement),
            Some(false)
        );
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn registering_a_downloaded_model_does_not_initialize_it_and_rejects_missing_cache() {
        let path =
            std::env::temp_dir().join(format!("officekit-deferred-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&path).unwrap();
        let runtime = super::DictationRuntime::new(None, true);
        let mut current = runtime.0.lock().unwrap();
        assert!(!super::speech_model_available(&current));
        super::register_deferred_speech_model(&mut current).unwrap();
        assert!(
            current.engine.is_none(),
            "missing models do not trigger downloads"
        );
        current.model = super::DictationModel::WhisperMedium;
        current.model_state = super::ModelState::Installed;
        assert!(
            super::register_deferred_speech_model_from_cache(&mut current, path.clone()).is_err()
        );
        assert_eq!(current.model_state, super::ModelState::NotInstalled);
        assert!(current.engine.is_none());
        let file = std::fs::File::create(path.join("ggml-medium.bin")).unwrap();
        file.set_len(1_533_763_059).unwrap();
        current.model_state = super::ModelState::Installed;
        super::register_deferred_speech_model_from_cache(&mut current, path.clone()).unwrap();
        assert!(super::speech_model_available(&current));
        let registered = current.engine.clone().unwrap();
        assert!(!registered.lock().unwrap().is_loaded());
        super::register_deferred_speech_model(&mut current).unwrap();
        assert!(
            std::sync::Arc::ptr_eq(&registered, current.engine.as_ref().unwrap()),
            "registration reuses the same deferred slot"
        );
        drop(current);
        drop(runtime);
        drop(registered);
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    #[cfg(target_os = "macos")]
    #[ignore = "requires the existing cached Whisper model and a synthetic WAV fixture"]
    fn cached_speech_first_use_memory_profile() {
        use super::{dictation::DictationModel, speech_model::SpeechModel};
        let fixture =
            std::env::var("OFFICEKIT_SPEECH_MEMORY_FIXTURE").expect("synthetic fixture path");
        let home = std::path::PathBuf::from(std::env::var_os("HOME").expect("home"));
        let model_id = DictationModel::WhisperMedium;
        let path = super::model_cache_directory(&home, model_id);
        assert!(
            super::model_files_present_for(&path, model_id),
            "cached Whisper Medium required; this test never downloads"
        );
        let mut samples =
            super::decode_audio_file_to_samples(std::path::Path::new(&fixture), || false).unwrap();
        let footprint = || {
            let output = std::process::Command::new("/usr/bin/footprint")
                .args([
                    "--noCategories",
                    "-f",
                    "bytes",
                    &std::process::id().to_string(),
                ])
                .output()
                .expect("macOS footprint");
            assert!(output.status.success());
            String::from_utf8(output.stdout)
                .unwrap()
                .lines()
                .find_map(|line| {
                    line.trim()
                        .strip_prefix("phys_footprint:")
                        .and_then(|value| value.split_whitespace().next())
                        .and_then(|value| value.parse::<u64>().ok())
                })
                .expect("physical footprint in bytes")
        };
        let mut engine =
            SpeechModel::deferred(move || super::load_cached_speech_model(model_id, &path));
        assert!(!engine.is_loaded());
        let registered = footprint();
        let first = super::transcribe_samples_buffer(
            &mut engine,
            model_id,
            &samples,
            false,
            Some("en"),
            &crate::dictation_quality::DecodeHints::default(),
        )
        .unwrap();
        assert!(
            !first.trim().is_empty(),
            "first invocation must transcribe, not just prepare"
        );
        assert!(engine.is_loaded());
        let first_use = footprint();
        let second = super::transcribe_samples_buffer(
            &mut engine,
            model_id,
            &samples,
            false,
            Some("en"),
            &crate::dictation_quality::DecodeHints::default(),
        )
        .unwrap();
        assert_eq!(
            first, second,
            "the loaded engine is reused on the second invocation"
        );
        let second_use = footprint();
        samples.fill(0.0);
        assert!(
            first_use > registered + 400 * 1024 * 1024,
            "Whisper Medium weights must be deferred, not allocated at registration"
        );
        println!(
            "OFFICEKIT_SPEECH_MEMORY {}",
            serde_json::json!({"registeredBytes":registered,"firstUseBytes":first_use,"secondUseBytes":second_use,"model":"whisper_medium"})
        );
    }

    #[test]
    fn captured_text_is_gone_after_a_session_is_cleared() {
        let runtime = super::DictationRuntime::new(None, true);
        let state = runtime.0.lock().unwrap();
        *state.focus_context.lock().unwrap() = Some(crate::dictation_quality::FocusContext {
            app_name: Some("Mail".into()),
            field_text: Some("private draft".into()),
            ..Default::default()
        });
        {
            let mut commit = state.commit_state.lock().unwrap();
            commit.reset(7);
            assert!(commit.commit(7, 0, 100, "already decoded words"));
        }
        assert_eq!(state.focus_app_name().as_deref(), Some("Mail"));

        // Consuming the context for one cleanup leaves nothing behind.
        assert!(state.take_focus_context().is_some());
        assert!(state.take_focus_context().is_none());

        *state.focus_context.lock().unwrap() = Some(Default::default());
        state.clear_session_text();
        assert!(state.focus_context.lock().unwrap().is_none());
        assert!(state
            .commit_state
            .lock()
            .unwrap()
            .committed_text()
            .is_empty());
        assert_eq!(state.commit_state.lock().unwrap().committed_end(), 0);
    }

    #[test]
    fn window_layout_geometry_covers_halves_corners_and_fullscreen_area() {
        let area = super::WindowBounds {
            x: -1920,
            y: 24,
            width: 1920,
            height: 1056,
        };
        assert_eq!(
            super::snap_target_bounds("left-half", area, area, 0),
            Some(super::WindowBounds {
                x: -1920,
                y: 24,
                width: 960,
                height: 1056
            })
        );
        assert_eq!(
            super::snap_target_bounds("top-right", area, area, 0),
            Some(super::WindowBounds {
                x: -960,
                y: 24,
                width: 960,
                height: 528
            })
        );
        assert_eq!(
            super::snap_target_bounds("maximize", area, area, 0),
            Some(area)
        );
        assert_eq!(
            super::snap_target_bounds("last-fourth", area, area, 20).map(|b| (b.x, b.width)),
            Some((-470, 450))
        );
        assert_eq!(
            super::snap_target_bounds("unsupported", area, area, 0),
            None
        );
    }

    #[test]
    fn monitor_move_centers_window_and_clamps_size_to_destination_work_area() {
        let current = super::WindowBounds {
            x: 100,
            y: 120,
            width: 1400,
            height: 900,
        };
        let destination = super::WindowBounds {
            x: 1920,
            y: -200,
            width: 1280,
            height: 800,
        };
        assert_eq!(
            super::move_to_monitor_bounds(current, destination),
            super::WindowBounds {
                x: 1920,
                y: -200,
                width: 1280,
                height: 800
            }
        );
        let smaller = super::WindowBounds {
            x: 1920,
            y: 40,
            width: 800,
            height: 600,
        };
        assert_eq!(
            super::move_to_monitor_bounds(
                super::WindowBounds {
                    x: 20,
                    y: 30,
                    width: 700,
                    height: 500
                },
                smaller
            ),
            super::WindowBounds {
                x: 1970,
                y: 90,
                width: 700,
                height: 500
            }
        );
    }

    #[test]
    fn dragged_window_edge_detection_prioritizes_corners_and_ignores_interior() {
        let area = super::WindowBounds {
            x: -100,
            y: 50,
            width: 1200,
            height: 900,
        };
        assert_eq!(
            super::edge_snap_action(
                super::WindowBounds {
                    x: -94,
                    y: 55,
                    width: 700,
                    height: 500
                },
                area,
                16
            ),
            Some("top-left")
        );
        assert_eq!(
            super::edge_snap_action(
                super::WindowBounds {
                    x: 400,
                    y: 200,
                    width: 700,
                    height: 500
                },
                area,
                16
            ),
            Some("right-half")
        );
        assert_eq!(
            super::edge_snap_action(
                super::WindowBounds {
                    x: 200,
                    y: 200,
                    width: 700,
                    height: 500
                },
                area,
                16
            ),
            None
        );
    }

    #[test]
    fn only_the_main_window_snaps_to_screen_edges() {
        assert!(super::window_snaps_to_edges("main"));
        assert!(!super::window_snaps_to_edges("quick-controls"));
        assert!(!super::window_snaps_to_edges("ergonomics"));
        assert!(!super::window_snaps_to_edges(""));
    }

    #[test]
    fn delayed_edge_snap_applies_only_for_the_current_enabled_preview() {
        assert!(super::edge_snap_should_apply(
            true,
            4,
            4,
            Some("left-half"),
            "left-half"
        ));
        assert!(!super::edge_snap_should_apply(
            false,
            4,
            4,
            Some("left-half"),
            "left-half"
        ));
        assert!(!super::edge_snap_should_apply(
            true,
            4,
            5,
            Some("left-half"),
            "left-half"
        ));
        assert!(!super::edge_snap_should_apply(
            true,
            4,
            4,
            Some("right-half"),
            "left-half"
        ));
        assert!(!super::edge_snap_should_apply(
            true,
            4,
            4,
            None,
            "left-half"
        ));
    }

    #[cfg(target_os = "macos")]
    fn f32_wav(samples: &[f32], rate: u32) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&0u32.to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&3u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&rate.to_le_bytes());
        bytes.extend_from_slice(&(rate * 4).to_le_bytes());
        bytes.extend_from_slice(&4u16.to_le_bytes());
        bytes.extend_from_slice(&32u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&((samples.len() * 4) as u32).to_le_bytes());
        for sample in samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        bytes
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn imported_audio_wav_requires_bounded_finite_mono_float_samples() {
        let valid = f32_wav(&vec![0.5; 1600], 16_000);
        let parsed = super::parse_mono_f32_wav(&valid).unwrap();
        assert_eq!(parsed.len(), 1600);
        assert!(parsed.iter().all(|sample| *sample == 0.5));

        let short = f32_wav(&vec![0.5; 100], 16_000);
        assert!(super::parse_mono_f32_wav(&short).is_err());
        let wrong_rate = f32_wav(&vec![0.5; 1600], 44_100);
        assert!(super::parse_mono_f32_wav(&wrong_rate).is_err());
        let non_finite = f32_wav(&vec![f32::NAN; 1600], 16_000);
        assert!(super::parse_mono_f32_wav(&non_finite).is_err());
    }

    #[test]
    fn backend_uses_a_free_loopback_port_when_the_default_is_occupied() {
        let occupied = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let preferred = occupied.local_addr().unwrap();
        assert!(std::net::TcpStream::connect_timeout(
            &preferred,
            std::time::Duration::from_millis(50)
        )
        .is_ok());
        let selected = super::bind_gateway_from(preferred)
            .unwrap()
            .local_addr()
            .unwrap();
        assert_ne!(selected, preferred);
        assert!(selected.ip().is_loopback());
    }

    #[test]
    fn capture_result_uses_sample_duration_and_reports_no_speech_without_generic_dto_error() {
        let result = super::captured_transcript("Recognized speech".into(), 16_000).unwrap();
        assert_eq!(result.audio_duration_seconds, 1.0);
        assert_eq!(result.text, "Recognized speech");
        assert_eq!(
            super::captured_transcript("  \n".into(), 16_000).unwrap_err(),
            "No speech was recognized. Check the microphone and try speaking again."
        );
        assert_eq!(
            super::captured_transcript("speech".into(), 0).unwrap_err(),
            "Captured audio duration is outside the supported limits. Try recording again."
        );
        assert_eq!(
            super::captured_transcript("speech".into(), 4_800_001).unwrap_err(),
            "Captured audio duration is outside the supported limits. Try recording again."
        );
        assert_eq!(
            super::captured_transcript("a".repeat(262_145), 16_000).unwrap_err(),
            "The transcript exceeds the 256 KiB text limit. Record a shorter passage."
        );
    }

    #[test]
    fn quick_capture_respects_meeting_shortcut_and_intended_target_ownership() {
        assert_eq!(
            super::quick_capture_preflight(false, false, false, false),
            Ok(false)
        );
        assert_eq!(
            super::quick_capture_preflight(true, true, false, false),
            Ok(true)
        );
        assert!(super::quick_capture_preflight(true, false, false, false)
            .unwrap_err()
            .contains("current recording"));
        assert!(super::quick_capture_preflight(false, false, true, false)
            .unwrap_err()
            .contains("meeting"));
        assert!(super::quick_capture_preflight(false, false, false, true)
            .unwrap_err()
            .contains("push-to-talk"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn closing_the_main_window_keeps_background_dictation_available() {
        use super::{
            should_keep_background_after_main_window_close, should_show_main_window_after_reopen,
        };

        assert!(should_keep_background_after_main_window_close("main"));
        assert!(!should_keep_background_after_main_window_close("settings"));
        assert!(should_show_main_window_after_reopen(false, false));
        assert!(!should_show_main_window_after_reopen(true, false));
        // Closing the mascot hides the last window; that is not a Dock reopen.
        assert!(!should_show_main_window_after_reopen(false, true));
    }

    #[test]
    fn a_lapsed_licence_stops_push_to_talk() {
        use crate::license_gate::LockState;
        for state in [
            LockState::Locked,
            LockState::Expired,
            LockState::Revoked,
            LockState::Removed,
        ] {
            assert!(
                super::licence_lapse_stops_dictation(state, false),
                "{state:?}"
            );
            assert!(
                !super::licence_lapse_stops_dictation(state, true),
                "dev unlock {state:?}"
            );
        }
        assert!(!super::licence_lapse_stops_dictation(
            LockState::Active,
            false
        ));
        assert!(!super::licence_lapse_stops_dictation(
            LockState::Checking,
            false
        ));
    }

    #[test]
    fn supported_local_profiles_register_dictation_commands() {
        assert!(super::dictation_commands_enabled("development"));
        assert!(super::dictation_commands_enabled("private-beta"));
        for profile in ["", "paid", "Development"] {
            assert!(!super::dictation_commands_enabled(profile));
        }
    }

    #[test]
    fn cleanup_runs_in_the_app_and_reports_each_stage() {
        let dictionary =
            std::collections::BTreeMap::from([("offis kit".to_string(), "OfficeKit".to_string())]);
        let outcome = cleanup_dictation_text(
            "um ship easy D P with offis kit",
            &dictionary,
            true,
            Some("en"),
            &["easydp".to_string()],
        )
        .expect("cleanup outcome");
        assert_eq!(outcome.text, "Ship easydp with OfficeKit.");
        assert_eq!(
            outcome.after_smart.as_deref(),
            Some("ship easy D P with offis kit")
        );
        let changes: Vec<_> = outcome
            .dictionary_changes
            .iter()
            .map(|change| (change.from.as_str(), change.to.as_str()))
            .collect();
        assert_eq!(
            changes,
            [("easy D P", "easydp"), ("offis kit", "OfficeKit")]
        );
        let plain = cleanup_dictation_text("hello", &dictionary, false, None, &[]).unwrap();
        assert_eq!(plain.text, "Hello.");
        assert!(plain.after_smart.is_none() && plain.dictionary_changes.is_empty());
    }

    #[test]
    fn cleanup_refuses_unusable_input_and_results_too_long_to_paste() {
        let none = std::collections::BTreeMap::new();
        for text in ["", " \n ", "bad\0text"] {
            assert_eq!(
                cleanup_dictation_text(text, &none, false, None, &[]).map(|outcome| outcome.text),
                Err("Dictation cleanup input is invalid".into())
            );
        }
        // Within the character limit, but longer than a paste in bytes.
        assert_eq!(
            cleanup_dictation_text(&"é".repeat(140_000), &none, false, None, &[])
                .map(|outcome| outcome.text),
            Err("Local transcript cleanup returned an invalid result".into())
        );
    }

    #[test]
    fn failed_attempts_are_classified_from_the_error_message() {
        for (message, kind) in [
            ("No speech was recognized. Try again.", "no-speech"),
            ("Audio capture failed; please try again", "capture-error"),
            ("No audio was captured; please try again", "capture-error"),
            (
                "No audio reached OfficeKit from the microphone. Check the input device.",
                "capture-error",
            ),
            ("Dictation exceeded the five-minute limit", "capture-error"),
            ("Local transcription failed", "model-error"),
            ("The local speech model is not ready", "model-error"),
            (
                "Local transcription is busy; please try again",
                "model-error",
            ),
        ] {
            assert_eq!(super::attempt_failure_kind(message), kind, "{message}");
        }
    }

    #[test]
    fn no_speech_errors_carry_capture_numbers_and_other_errors_do_not() {
        let capture = dictation_quality::CaptureStats {
            recorded_seconds: 6.0,
            speech_seconds: 0.0,
            had_speech: false,
            level_db: Some(-58.0),
        };
        let message = with_capture_numbers("No speech was recognized. Try again.".into(), &capture);
        assert_eq!(
            message,
            "No speech was recognized. Try again. Recorded 6.0 s, speech found 0.0 s, loudest level -58 dB."
        );
        let silent = dictation_quality::CaptureStats {
            level_db: None,
            ..capture.clone()
        };
        assert!(
            with_capture_numbers("No speech was recognized.".into(), &silent)
                .ends_with("loudest level silent.")
        );
        assert_eq!(
            with_capture_numbers("Audio capture failed".into(), &capture),
            "Audio capture failed"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn native_microphone_status_query_returns_a_known_os_state() {
        let code = unsafe { super::officekit_dictation_microphone_permission_status() };
        assert!((0..=3).contains(&code));
    }

    #[test]
    fn microphone_permission_messages_match_each_native_state() {
        for (permission, expected) in [
            (
                MicrophonePermission::Granted,
                "Microphone access is enabled.",
            ),
            (
                MicrophonePermission::Undetermined,
                "Allow microphone access to dictate.",
            ),
            (
                MicrophonePermission::Denied,
                "Allow microphone access in System Settings.",
            ),
            (
                MicrophonePermission::Unavailable,
                "Microphone access is unavailable on this Mac.",
            ),
        ] {
            let status = dictation_microphone_status_for(permission, true);
            assert_eq!(status.permission, permission);
            assert_eq!(status.message, expected);
        }
        let missing = dictation_microphone_status_for(MicrophonePermission::Granted, false);
        assert_eq!(missing.permission, MicrophonePermission::Granted);
        assert!(!missing.input_available);
        assert!(missing.message.contains("No microphone detected"));
    }

    #[test]
    fn accessibility_permission_messages_match_each_native_state() {
        for (permission, expected) in [
            (
                crate::dictation::AccessibilityPermission::Granted,
                "App control is allowed.",
            ),
            (
                crate::dictation::AccessibilityPermission::Denied,
                "Allow App control to use the dictation shortcut.",
            ),
            (
                crate::dictation::AccessibilityPermission::Unavailable,
                "App control is unavailable on this Mac.",
            ),
        ] {
            let status = dictation_accessibility_status_for(permission, 2703);
            assert_eq!(status.permission, permission);
            assert_eq!(status.message, expected);
        }
    }

    #[test]
    fn app_control_steps_name_what_this_macos_shows() {
        use crate::dictation::AccessibilityPermission::{ChosenApps, Denied, Granted};
        let steps = |permission, macos| dictation_accessibility_status_for(permission, macos).steps;
        assert!(steps(Denied, 2605).contains("In Accessibility,"));
        assert!(steps(Denied, 2700).contains("Device Control and Data Access"));
        assert!(steps(Denied, 2702).contains("Device Control and Data Access"));
        assert!(steps(Denied, 2703).contains("Override System Protections"));
        assert!(steps(Denied, 2801).contains("System & App Protection Override"));
        // A copy with another signature leaves an entry that no longer counts.
        assert!([2605, 2702, 2703]
            .iter()
            .all(|macos| steps(Denied, *macos).contains("Remove it with −")));
        assert!(steps(ChosenApps, 2703).starts_with("Only the apps you chose"));
        assert_eq!(steps(Granted, 2703), "");
    }

    #[test]
    fn dictation_permission_settings_links_are_allowlisted() {
        assert_eq!(
            dictation_permission_settings_url("microphone"),
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
        );
        assert_eq!(
            dictation_permission_settings_url("accessibility"),
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
        );
        assert_eq!(
            dictation_permission_settings_url("keyboard"),
            Some("x-apple.systempreferences:com.apple.Keyboard-Settings.extension")
        );
        assert_eq!(dictation_permission_settings_url("arbitrary"), None);
    }

    #[test]
    fn sidecar_startup_failure_events_are_distinguished_from_output() {
        assert!(startup_event_is_failure(&CommandEvent::Terminated(
            TerminatedPayload {
                code: Some(1),
                signal: None,
            },
        )));
        assert!(startup_event_is_failure(&CommandEvent::Error(
            "sidecar event error".to_string(),
        )));
        assert!(!startup_event_is_failure(&CommandEvent::Stdout(vec![b'o'])));
        assert!(!startup_event_is_failure(&CommandEvent::Stderr(vec![b'w'])));
    }

    #[test]
    fn readiness_request_sends_a_challenge_and_never_the_token() {
        let request = health_request("127.0.0.1:8000", CHALLENGE);

        assert!(request.contains(&format!("X-OfficeKit-Challenge: {CHALLENGE}\r\n")));
        assert!(!request.contains("Authorization"));
        assert!(request.starts_with("GET /api/health HTTP/1.0\r\n"));
    }

    // The same value is in tests/test_backend_main_unittest.py.
    const TOKEN: &str = "0123456789abcdef0123456789abcdef";
    const CHALLENGE: &str = "00112233445566778899aabbccddeeff";
    const PROOF: &str = "657c1a9f97131a5949389d810f607be51d6eb19c0e15c9409b37a96163c29b37";

    #[test]
    fn readiness_needs_a_proof_made_with_this_launchs_token() {
        let answer = |proof: &str| {
            format!(
                "HTTP/1.1 200 OK\r\n\r\n{{\"status\":\"ok\",\"service\":\"officekit-api\",\"version\":\"{}\",\"proof\":\"{proof}\"}}",
                env!("CARGO_PKG_VERSION")
            )
        };
        let accepted = |proof: &str, token: &str, challenge: &str| {
            health_response_is_accepted(answer(proof).as_bytes(), token, challenge)
        };
        assert!(accepted(PROOF, TOKEN, CHALLENGE));
        assert!(!accepted(
            PROOF,
            "another-token-of-the-same-length",
            CHALLENGE
        ));
        assert!(!accepted(PROOF, TOKEN, "ffeeddccbbaa99887766554433221100"));
        assert!(!accepted(&PROOF[..62], TOKEN, CHALLENGE));
        assert!(!accepted("", TOKEN, CHALLENGE));
        assert!(!accepted("not hex", TOKEN, CHALLENGE));
    }

    #[test]
    fn readiness_accepts_only_the_officekit_health_payload() {
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{{\"status\":\"ok\",\"service\":\"officekit-api\",\"version\":\"{}\",\"proof\":\"{PROOF}\"}}",
            env!("CARGO_PKG_VERSION")
        );

        assert!(health_response_is_accepted(
            response.as_bytes(),
            TOKEN,
            CHALLENGE
        ));
    }

    #[test]
    fn readiness_rejects_non_success_http_statuses() {
        let response = b"HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\n\r\n{\"status\":\"ok\",\"service\":\"officekit-api\"}";

        assert!(!health_response_is_accepted(response, TOKEN, CHALLENGE));
    }

    #[test]
    fn readiness_rejects_an_unrelated_service() {
        let response = b"HTTP/1.1 200 OK\r\n\r\n{\"status\":\"ok\",\"service\":\"other\"}";

        assert!(!health_response_is_accepted(response, TOKEN, CHALLENGE));
    }

    #[test]
    fn readiness_rejects_missing_or_mismatched_backend_versions() {
        let missing_version =
            b"HTTP/1.1 200 OK\r\n\r\n{\"status\":\"ok\",\"service\":\"officekit-api\"}";
        let wrong_version = b"HTTP/1.1 200 OK\r\n\r\n{\"status\":\"ok\",\"service\":\"officekit-api\",\"version\":\"0.0.0\"}";

        assert!(!health_response_is_accepted(
            missing_version,
            TOKEN,
            CHALLENGE
        ));
        assert!(!health_response_is_accepted(
            wrong_version,
            TOKEN,
            CHALLENGE
        ));
    }

    #[test]
    fn readiness_rejects_oversized_health_responses_even_if_json_is_valid() {
        let mut response = format!(
            "HTTP/1.1 200 OK\r\n\r\n{{\"status\":\"ok\",\"service\":\"officekit-api\",\"version\":\"{}\",\"proof\":\"{PROOF}\"}}",
            env!("CARGO_PKG_VERSION")
        )
        .into_bytes();
        response.extend(std::iter::repeat(b' ').take(16 * 1024));

        assert!(!health_response_is_accepted(&response, TOKEN, CHALLENGE));
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn a_recording_started_at_once_forgets_the_last_ones_call() {
        let mut end = super::call_detect::CallEnd::default();
        for _ in 0..60 {
            end.tick(true, Some(Some("Zoom")));
        }
        *super::CALL_END.lock().unwrap() = Some(end);
        super::forget_last_call();
        assert_eq!(*super::CALL_END.lock().unwrap(), None);
    }

    #[test]
    fn readiness_rejects_malformed_or_incomplete_payloads() {
        assert!(!health_response_is_accepted(b"not http", TOKEN, CHALLENGE));
        assert!(!health_response_is_accepted(
            b"HTTP/1.1 200 OK\r\n\r\nnot json",
            TOKEN,
            CHALLENGE
        ));
        assert!(!health_response_is_accepted(
            b"HTTP/1.1 200 OK\r\n\r\n{\"service\":\"officekit-api\"}",
            TOKEN,
            CHALLENGE
        ));
    }
}
