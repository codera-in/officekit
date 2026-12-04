//! "Pause all for 1 hour" in Quick controls (UI item 10, approved 2026-12-04).
//!
//! Pausing turns every tool off the way "Disable all" did, remembers which ones were on, and turns those back on
//! by itself an hour later. Resuming early restores them at once. Meeting Recorder and Listen In are never turned
//! back on by themselves: a recording or a listening session only starts when the user asks for it. Nothing here
//! is saved to disk, so quitting OfficeKit during a pause leaves the paused tools off.

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How long a pause lasts.
pub const PAUSE_DURATION: Duration = Duration::from_secs(60 * 60);

/// The switches a pause may turn back on, in the order they are restored.
pub const RESTORABLE_TOOLS: [&str; 14] = [
    "speechCoach",
    "speechToText",
    "windowManager",
    "clipboardHistory",
    "ergonomics",
    "desktops",
    "menuCpu",
    "menuRam",
    "menuStorage",
    "menuNetwork",
    "menuGpu",
    "menuTemperature",
    "menuBattery",
    "menuBluetooth",
];

#[derive(Debug, Default)]
struct PauseState {
    generation: u64,
    active: Option<ActivePause>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ActivePause {
    generation: u64,
    until_ms: u64,
    tools: Vec<String>,
}

static PAUSE: Mutex<PauseState> = Mutex::new(PauseState {
    generation: 0,
    active: None,
});

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

/// The tools to turn back on after the pause: those that were on, limited to the restorable list.
pub fn tools_to_restore(on: &[(&str, bool)]) -> Vec<String> {
    RESTORABLE_TOOLS
        .iter()
        .filter(|tool| on.iter().any(|(name, enabled)| name == *tool && *enabled))
        .map(|tool| (*tool).to_string())
        .collect()
}

fn begin_in(state: &mut PauseState, now_ms: u64, tools: Vec<String>) -> (u64, u64) {
    // Pausing again while paused keeps the tools from the first pause; they are the ones the user had on.
    let tools = match state.active.take() {
        Some(previous) => {
            let mut merged = previous.tools;
            for tool in tools {
                if !merged.contains(&tool) {
                    merged.push(tool);
                }
            }
            merged
        }
        None => tools,
    };
    state.generation += 1;
    let until_ms = now_ms + PAUSE_DURATION.as_millis() as u64;
    state.active = Some(ActivePause {
        generation: state.generation,
        until_ms,
        tools,
    });
    (state.generation, until_ms)
}

fn finish_in(state: &mut PauseState, generation: Option<u64>) -> Option<Vec<String>> {
    match (&state.active, generation) {
        (Some(active), Some(expected)) if active.generation != expected => None,
        (Some(_), _) => state.active.take().map(|active| active.tools),
        (None, _) => None,
    }
}

/// Starts (or extends) a pause; returns its generation, which the timer passes back to `finish`.
pub fn begin(now_ms: u64, tools: Vec<String>) -> u64 {
    let mut state = PAUSE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    begin_in(&mut state, now_ms, tools).0
}

/// Ends the pause and returns the tools to turn back on. With a generation (the timer), only that pause ends;
/// without one (Resume), whatever pause is running ends.
pub fn finish(generation: Option<u64>) -> Option<Vec<String>> {
    let mut state = PAUSE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    finish_in(&mut state, generation)
}

/// When the running pause ends, in milliseconds since 1970; None when nothing is paused.
pub fn paused_until() -> Option<u64> {
    PAUSE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .active
        .as_ref()
        .map(|active| active.until_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_tools_that_were_on_and_may_be_restored_come_back() {
        let on = [
            ("speechCoach", true),
            ("listenIn", true),
            ("meetingRecorder", true),
            ("windowManager", false),
            ("menuCpu", true),
            ("desktops", true),
        ];
        assert_eq!(
            tools_to_restore(&on),
            vec!["speechCoach", "desktops", "menuCpu"],
            "Listen In and Meeting Recorder never restart by themselves"
        );
        assert!(tools_to_restore(&[]).is_empty());
    }

    #[test]
    fn a_pause_lasts_one_hour_and_the_timer_ends_only_its_own_pause() {
        let mut state = PauseState::default();
        let (first, until) = begin_in(&mut state, 1_000, vec!["menuCpu".into()]);
        assert_eq!(until, 1_000 + 3_600_000);
        // Pausing again extends the pause and keeps what the first one turned off.
        let (second, _) = begin_in(&mut state, 2_000, vec!["desktops".into()]);
        assert_ne!(first, second);
        assert_eq!(
            finish_in(&mut state, Some(first)),
            None,
            "a stale timer does nothing"
        );
        assert_eq!(
            finish_in(&mut state, Some(second)),
            Some(vec!["menuCpu".to_string(), "desktops".to_string()])
        );
        assert_eq!(state.active, None);
        assert_eq!(finish_in(&mut state, Some(second)), None, "ends once");
    }

    #[test]
    fn resume_ends_any_running_pause_at_once() {
        let mut state = PauseState::default();
        assert_eq!(finish_in(&mut state, None), None, "nothing to resume");
        let (generation, _) = begin_in(&mut state, 0, vec!["ergonomics".into()]);
        assert_eq!(
            finish_in(&mut state, None),
            Some(vec!["ergonomics".to_string()])
        );
        assert_eq!(
            finish_in(&mut state, Some(generation)),
            None,
            "the hour's timer finds nothing left to restore"
        );
    }

    #[test]
    fn the_restorable_list_covers_every_switch_disable_all_turns_off() {
        for tool in crate::DISABLE_ALL_TOOLS {
            assert!(RESTORABLE_TOOLS.contains(&tool), "{tool} comes back");
        }
        assert!(!RESTORABLE_TOOLS.contains(&"meetingRecorder"));
        assert!(!RESTORABLE_TOOLS.contains(&"listenIn"));
    }
}
