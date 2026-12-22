//! The saved-meeting card (approved mock meeting-saved-popup, 2026-12-16).
//!
//! When a meeting recording stops, the main window drives a small card in the reminder corner through each step:
//! finishing the transcript, writing the notes, and the saved notes (or no speech, or notes that failed). The card
//! is its own window, hidden from screen sharing, shown without taking focus from the call, and stays until it is
//! closed. Its buttons go back to the main window as events; the transcript and notes never pass through it, only
//! the title, counts and the first lines of the summary.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime as TauriRuntime, State, WebviewWindow};

pub const LABEL: &str = "meeting-result";
pub const ACTION_EVENT: &str = "meeting-result-action";
const MAX_ID: usize = 64;
const MAX_TITLE: usize = 120;
const MAX_SUMMARY: usize = 400;
const MAX_NOTE: usize = 80;
/// A day: longer recordings are not made by the recorder, so a larger number is a bad request.
const MAX_MINUTES: u32 = 24 * 60;
const MAX_ETA_SECONDS: u32 = 60 * 60;
/// "call-ended" asks whether to stop (approved mock meeting-recording-upgrade); the rest follow a stop.
pub const STEPS: [&str; 6] = [
    "call-ended",
    "finishing",
    "notes",
    "saved",
    "empty",
    "failed",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MeetingResultCard {
    /// The main window's id for this recording, echoed back with each action.
    pub id: String,
    pub step: String,
    pub title: String,
    #[serde(default)]
    pub minutes: u32,
    #[serde(default)]
    pub words: u32,
    #[serde(default)]
    pub action_items: Option<u32>,
    /// The first lines of the notes' summary, shown on the saved card.
    #[serde(default)]
    pub summary: String,
    /// A short reason beside the failed step, such as "model not ready".
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub notes_eta_seconds: Option<u32>,
    /// Speech Coach coached this meeting: how many tips its Coaching tab holds (approved mock meeting-coaching).
    #[serde(default)]
    pub coaching_tips: Option<u32>,
}

fn plain(text: &str, max: usize) -> bool {
    text.chars().count() <= max && !text.chars().any(|c| c.is_control() && c != '\n')
}

impl MeetingResultCard {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.id.is_empty()
            || self.id.len() > MAX_ID
            || !self
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err("The meeting card needs a short id");
        }
        if !STEPS.contains(&self.step.as_str()) {
            return Err("Unknown meeting card step");
        }
        if self.title.trim().is_empty()
            || !plain(&self.title, MAX_TITLE)
            || self.title.contains('\n')
        {
            return Err("The meeting card needs a one-line title of at most 120 characters");
        }
        if !plain(&self.summary, MAX_SUMMARY) {
            return Err("The meeting card summary is too long");
        }
        if !plain(&self.note, MAX_NOTE) || self.note.contains('\n') {
            return Err("The meeting card note is too long");
        }
        if self.minutes > MAX_MINUTES
            || self
                .notes_eta_seconds
                .is_some_and(|eta| eta > MAX_ETA_SECONDS)
            || self.action_items.is_some_and(|items| items > 999)
            || self.coaching_tips.is_some_and(|tips| tips > 999)
        {
            return Err("The meeting card numbers are out of range");
        }
        Ok(())
    }
}

/// The buttons each step offers (the mock's frames): anything else is refused.
pub fn action_allowed(card: &MeetingResultCard, action: &str) -> bool {
    match action {
        "close" => true,
        "open-notes" | "copy" => card.step == "saved",
        "open-coaching" => card.step == "saved" && card.coaching_tips.is_some_and(|tips| tips > 0),
        "open-transcript" => matches!(card.step.as_str(), "notes" | "failed"),
        "open-recorder" => card.step == "empty",
        "retry" => card.step == "failed",
        "stop-recording" | "keep-recording" => card.step == "call-ended",
        _ => false,
    }
}

/// Copy keeps the card; Try again and Stop keep it for the steps that follow; the rest close it.
pub fn closes_card(action: &str) -> bool {
    !matches!(action, "copy" | "retry" | "stop-recording")
}

#[derive(Default)]
pub struct MeetingResultState(pub Mutex<Option<MeetingResultCard>>);

#[derive(Clone, Serialize)]
struct ActionPayload {
    id: String,
    action: String,
}

fn from_main<R: TauriRuntime>(window: &WebviewWindow<R>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("The meeting card is driven by the main OfficeKit window".into());
    }
    Ok(())
}

fn from_card<R: TauriRuntime>(window: &WebviewWindow<R>) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Only the meeting card can act on itself".into());
    }
    Ok(())
}

fn open_window<R: TauriRuntime>(app: &AppHandle<R>) -> Result<(), String> {
    if app.get_webview_window(LABEL).is_some() {
        // Already up: the page reads the new step on its next poll.
        return Ok(());
    }
    let window = tauri::WebviewWindowBuilder::new(
        app,
        LABEL,
        tauri::WebviewUrl::App("assets/meeting-result.html".into()),
    )
    .title("OfficeKit meeting")
    .inner_size(
        crate::ergonomics::CARD_WIDTH,
        crate::ergonomics::CARD_HEIGHT,
    )
    .transparent(true)
    .shadow(false)
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    // Like the reminder: the meeting's title and summary stay out of screen shares.
    .content_protected(true)
    .skip_taskbar(true)
    .visible(false)
    .focused(false)
    .focusable(true)
    .accept_first_mouse(true)
    .build()
    .map_err(|_| "Cannot create the meeting card".to_string())?;
    crate::ergonomics::place_in_reminder_corner(app, &window)?;
    crate::ergonomics::show_card(app, &window)
}

fn close_window<R: TauriRuntime>(app: &AppHandle<R>, state: &MeetingResultState) {
    if let Ok(mut card) = state.0.lock() {
        *card = None;
    }
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

/// The main window shows or moves the card to a step. A different recording's card replaces the one shown.
#[tauri::command]
pub fn meeting_result_show<R: TauriRuntime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: State<'_, MeetingResultState>,
    card: MeetingResultCard,
) -> Result<(), String> {
    from_main(&window)?;
    card.validate()?;
    *state
        .0
        .lock()
        .map_err(|_| "The meeting card is unavailable".to_string())? = Some(card);
    open_window(&app)
}

/// The main window closes the card, for example when the Meeting recorder is already in front.
#[tauri::command]
pub fn meeting_result_close<R: TauriRuntime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: State<'_, MeetingResultState>,
) -> Result<(), String> {
    from_main(&window)?;
    close_window(&app, &state);
    Ok(())
}

#[tauri::command]
pub fn meeting_result_get<R: TauriRuntime>(
    window: WebviewWindow<R>,
    state: State<'_, MeetingResultState>,
) -> Result<Option<MeetingResultCard>, String> {
    from_card(&window)?;
    Ok(state
        .0
        .lock()
        .map_err(|_| "The meeting card is unavailable".to_string())?
        .clone())
}

/// A press on the card. Open… brings OfficeKit to the front on that meeting; the main window does the work.
#[tauri::command]
pub fn meeting_result_action<R: TauriRuntime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: State<'_, MeetingResultState>,
    id: String,
    action: String,
) -> Result<(), String> {
    from_card(&window)?;
    let card = state
        .0
        .lock()
        .map_err(|_| "The meeting card is unavailable".to_string())?
        .clone()
        .ok_or("The meeting card has closed")?;
    if card.id != id {
        return Err("This card has changed; use the current one".into());
    }
    if !action_allowed(&card, &action) {
        return Err("That action is not offered on this card".into());
    }
    if closes_card(&action) {
        close_window(&app, &state);
    }
    // Close is sent on too, so a later step of this meeting does not bring the card back.
    if action.starts_with("open-") {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.unminimize();
            let _ = main.show();
            let _ = main.set_focus();
        }
    }
    app.emit_to(
        "main",
        ACTION_EVENT,
        ActionPayload {
            id: card.id,
            action,
        },
    )
    .map_err(|_| "OfficeKit could not open the meeting".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(step: &str) -> MeetingResultCard {
        MeetingResultCard {
            id: "meeting-1734300000".into(),
            step: step.into(),
            title: "Weekly sync".into(),
            minutes: 42,
            words: 5812,
            action_items: Some(3),
            summary: "Agreed to ship on Friday.".into(),
            note: String::new(),
            notes_eta_seconds: None,
            coaching_tips: None,
        }
    }

    #[test]
    fn a_card_is_typed_bounded_and_one_line_where_it_must_be() {
        for step in STEPS {
            assert!(card(step).validate().is_ok(), "{step}");
        }
        let bad = [
            MeetingResultCard {
                step: "done".into(),
                ..card("saved")
            },
            MeetingResultCard {
                id: String::new(),
                ..card("saved")
            },
            MeetingResultCard {
                id: "a b".into(),
                ..card("saved")
            },
            MeetingResultCard {
                id: "x".repeat(65),
                ..card("saved")
            },
            MeetingResultCard {
                title: "  ".into(),
                ..card("saved")
            },
            MeetingResultCard {
                title: "two\nlines".into(),
                ..card("saved")
            },
            MeetingResultCard {
                title: "t".repeat(121),
                ..card("saved")
            },
            MeetingResultCard {
                summary: "s".repeat(401),
                ..card("saved")
            },
            MeetingResultCard {
                summary: "bell\u{7}".into(),
                ..card("saved")
            },
            MeetingResultCard {
                note: "n".repeat(81),
                ..card("failed")
            },
            MeetingResultCard {
                minutes: MAX_MINUTES + 1,
                ..card("saved")
            },
            MeetingResultCard {
                notes_eta_seconds: Some(MAX_ETA_SECONDS + 1),
                ..card("notes")
            },
            MeetingResultCard {
                action_items: Some(1000),
                ..card("saved")
            },
            MeetingResultCard {
                coaching_tips: Some(1000),
                ..card("saved")
            },
        ];
        for card in bad {
            assert!(card.validate().is_err(), "{card:?}");
        }
        // Exactly at the limits is fine, and a summary may run over two lines.
        let edge = MeetingResultCard {
            title: "t".repeat(MAX_TITLE),
            summary: format!("{}\n{}", "s".repeat(199), "s".repeat(200)),
            note: "n".repeat(MAX_NOTE),
            minutes: MAX_MINUTES,
            ..card("saved")
        };
        assert!(edge.validate().is_ok());
    }

    #[test]
    fn unknown_fields_are_refused() {
        let json = r#"{"id":"m1","step":"saved","title":"T","transcript":"secret"}"#;
        assert!(serde_json::from_str::<MeetingResultCard>(json).is_err());
        let json = r#"{"id":"m1","step":"saved","title":"T"}"#;
        assert!(serde_json::from_str::<MeetingResultCard>(json).is_ok());
    }

    #[test]
    fn each_step_offers_only_its_own_buttons() {
        let offered = |step: &str| {
            [
                "close",
                "open-notes",
                "copy",
                "open-transcript",
                "open-recorder",
                "retry",
                "stop-recording",
                "keep-recording",
                "delete",
            ]
            .into_iter()
            .filter(|action| action_allowed(&card(step), action))
            .collect::<Vec<_>>()
        };
        assert_eq!(
            offered("call-ended"),
            ["close", "stop-recording", "keep-recording"]
        );
        assert_eq!(offered("finishing"), ["close"]);
        assert_eq!(offered("notes"), ["close", "open-transcript"]);
        assert_eq!(offered("saved"), ["close", "open-notes", "copy"]);
        assert_eq!(offered("empty"), ["close", "open-recorder"]);
        assert_eq!(offered("failed"), ["close", "open-transcript", "retry"]);
        assert!(!closes_card("copy") && !closes_card("retry") && !closes_card("stop-recording"));
        assert!(closes_card("keep-recording"));
        assert!(closes_card("close") && closes_card("open-notes") && closes_card("open-recorder"));
    }

    #[test]
    fn open_coaching_is_offered_only_on_a_saved_card_with_tips() {
        let with = |step: &str, tips: Option<u32>| MeetingResultCard {
            coaching_tips: tips,
            ..card(step)
        };
        assert!(action_allowed(&with("saved", Some(4)), "open-coaching"));
        assert!(!action_allowed(&with("saved", Some(0)), "open-coaching"));
        assert!(!action_allowed(&with("saved", None), "open-coaching"));
        assert!(!action_allowed(&with("notes", Some(4)), "open-coaching"));
        assert!(closes_card("open-coaching"));
    }
}
