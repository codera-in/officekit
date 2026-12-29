//! Opt-in reminders. The pure clock-driven core never calls the window or motion bridges.
use crate::call_detect;
use crate::companion_position;
use crate::headphone_motion::{self, MotionSnapshot};
use crate::meeting_calendar::{self, CalendarCore, CalendarSnapshot, MeetingSettings};
use chrono::Timelike;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, Runtime as TauriRuntime};
const KINDS: [&str; 3] = ["break", "eyes", "water"];
pub(crate) const CALENDAR_PRIVACY: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars";
const READY_SECONDS: u64 = 60;
// Reminder timers count active time only. The person is away once there has been no hardware
// keyboard, mouse or trackpad input (and no dictation) for this long; while away the timers hold
// still and nothing opens (owner decision, 2026-12-10).
const AWAY_AFTER_SECONDS: u64 = 120;
// Away for this long counts as a break: eye rest and move & stretch start again from full.
// Water keeps its own timer.
const NATURAL_BREAK_SECONDS: u64 = 300;
// How long the status line says "Break taken while you were away" after the person is back.
const NATURAL_BREAK_NOTICE_SECONDS: u64 = 60;
// A wellness reminder fades in over the last two minutes before it is due, a meeting over the
// 25 minutes from 30 to 5 minutes out. The bubble is not shown below 5% so it never blocks a click.
const TEASER_SECONDS: u64 = 120;
const TEASER_VISIBLE_SECONDS: u64 = TEASER_SECONDS * 95 / 100;
const MEETING_FULL_SECONDS: u64 = 5 * 60;
const MEETING_VISIBLE_SECONDS: u64 =
    MEETING_FULL_SECONDS + (meeting_calendar::LEAD_SECONDS - MEETING_FULL_SECONDS) * 95 / 100;
const HEAD_ANGLE_DEGREES: f64 = 15.0;
const HEAD_RECOVERY_DEGREES: f64 = 5.0;
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReminderSettings {
    pub enabled: bool,
    pub interval_minutes: u32,
    pub duration_seconds: u32,
    pub snooze_minutes: u32,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PostureSettings {
    pub enabled: bool,
    pub dwell_seconds: u32,
    pub cooldown_minutes: u32,
    pub snooze_minutes: u32,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuietHours {
    pub enabled: bool,
    pub start_minutes: u16,
    pub end_minutes: u16,
}
impl QuietHours {
    fn contains(&self, m: u16) -> bool {
        self.enabled
            && if self.start_minutes < self.end_minutes {
                m >= self.start_minutes && m < self.end_minutes
            } else {
                m >= self.start_minutes || m < self.end_minutes
            }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub version: u8,
    pub corner: String,
    pub reduced_motion: bool,
    pub quiet_hours: QuietHours,
    pub breaks: ReminderSettings,
    pub eyes: ReminderSettings,
    pub water: ReminderSettings,
    pub posture: PostureSettings,
    #[serde(default)]
    pub meetings: MeetingSettings,
    #[serde(default)]
    pub quick_controls_paused: bool,
    /// How a break reminder is shown while the microphone is free: "full" (the whole display, dimmed),
    /// "side" (a full-height column on the right) or "corner" (the card in the chosen corner).
    #[serde(default = "default_reminder_style")]
    pub reminder_style: String,
    /// While another app holds the microphone: "corner" (the card, so a call is not covered) or "off".
    #[serde(default = "default_mic_use")]
    pub mic_use: String,
}

fn default_reminder_style() -> String {
    "full".into()
}

fn default_mic_use() -> String {
    "corner".into()
}

/// The style a reminder is shown in right now: the chosen one, unless the microphone is in use, when it is the corner card.
pub fn presentation(settings: &Settings, mic_busy: bool) -> &'static str {
    match (mic_busy, settings.reminder_style.as_str()) {
        (true, _) | (false, "corner") => "corner",
        (false, "side") => "side",
        _ => "full",
    }
}

/// Set by the reminder loop each second: whether any app other than OfficeKit holds the microphone.
pub static MIC_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Set by the reminder loop each second when the microphone state cannot be read. Unknown is not busy: "Off"
/// does not hide reminders on a guess, but a break reminder stays a corner card, never the full screen.
pub static MIC_UNKNOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The style of a wellness reminder, given the microphone state. An unknown state takes the corner card.
pub fn wellness_presentation(
    settings: &Settings,
    mic_busy: bool,
    mic_unknown: bool,
) -> &'static str {
    if mic_unknown {
        "corner"
    } else {
        presentation(settings, mic_busy)
    }
}

/// A wellness reminder that `view` hides because the microphone is busy and "Off" is chosen. It is not on
/// screen, so it must not hold back a call or meeting prompt.
fn wellness_hidden(s: &Snapshot) -> bool {
    s.mic_busy
        && s.settings.mic_use == "off"
        && s.prompt
            .as_ref()
            .is_some_and(|prompt| !matches!(prompt.kind.as_str(), "meeting" | "call"))
}
impl Default for Settings {
    fn default() -> Self {
        let r = |interval_minutes, duration_seconds| ReminderSettings {
            enabled: false,
            interval_minutes,
            duration_seconds,
            snooze_minutes: 5,
        };
        Self {
            version: 1,
            corner: "bottom-right".into(),
            reduced_motion: false,
            quiet_hours: QuietHours {
                enabled: true,
                start_minutes: 1320,
                end_minutes: 480,
            },
            breaks: r(50, 120),
            eyes: r(20, 20),
            water: r(60, 0),
            posture: PostureSettings {
                enabled: false,
                dwell_seconds: 20,
                cooldown_minutes: 5,
                snooze_minutes: 5,
            },
            meetings: MeetingSettings::default(),
            quick_controls_paused: false,
            reminder_style: default_reminder_style(),
            mic_use: default_mic_use(),
        }
    }
}
impl Settings {
    fn validate(&self) -> Result<(), String> {
        self.meetings.validate()?;
        if self.version != 1
            || !["top-left", "top-right", "bottom-left", "bottom-right"]
                .contains(&self.corner.as_str())
        {
            return Err("Unsupported reminder settings version or corner".into());
        }
        if !["full", "side", "corner"].contains(&self.reminder_style.as_str())
            || !["corner", "off"].contains(&self.mic_use.as_str())
        {
            return Err("Unsupported reminder style or microphone choice".into());
        }
        if self.quiet_hours.start_minutes > 1439
            || self.quiet_hours.end_minutes > 1439
            || self.quiet_hours.start_minutes == self.quiet_hours.end_minutes
        {
            return Err("Quiet hours need distinct start/end times within the day".into());
        }
        for (r, max, dmin, dmax) in [
            (&self.breaks, 180, 20, 900),
            (&self.eyes, 120, 10, 120),
            (&self.water, 240, 0, 0),
        ] {
            if !(5..=max).contains(&r.interval_minutes)
                || !(dmin..=dmax).contains(&r.duration_seconds)
                || !(1..=60).contains(&r.snooze_minutes)
            {
                return Err("Reminder interval, duration, or snooze is out of range".into());
            }
        }
        if !(5..=120).contains(&self.posture.dwell_seconds)
            || !(1..=60).contains(&self.posture.cooldown_minutes)
            || !(1..=60).contains(&self.posture.snooze_minutes)
        {
            return Err("Posture timing is out of range".into());
        }
        Ok(())
    }
    fn reminders(&self) -> [&ReminderSettings; 3] {
        [&self.breaks, &self.eyes, &self.water]
    }
}
fn safe_restart_settings(mut settings: Settings) -> Settings {
    // Headphone sensing is a separate permissioned opt-in for every app session.
    settings.posture.enabled = false;
    settings
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    pub id: String,
    pub kind: String,
    pub phase: String,
    pub remaining_seconds: Option<u64>,
    pub preview: bool,
    /// A meeting or call is under way and the person can press Record to start a local transcript.
    pub record_offer: bool,
    /// For kind "call": the call app's name, or None when only a browser holds the microphone.
    pub call_app: Option<String>,
    #[serde(skip)]
    deadline: u64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NextDue {
    kind: String,
    seconds: Option<u64>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    settings: Settings,
    /// The style the reminder is shown in now ("full", "side" or "corner", after the microphone rule), or "pill"
    /// for the warning before a break (see `prompt_presentation`).
    presentation: &'static str,
    /// Whether another app holds the microphone right now.
    mic_busy: bool,
    activity_supported: bool,
    paused_remaining_seconds: Option<u64>,
    /// Active seconds left per reminder: they count down only while the person is at the Mac.
    next_due: Vec<NextDue>,
    /// No hardware input or dictation for AWAY_AFTER_SECONDS: timers hold still, nothing opens.
    away: bool,
    /// The person came back from a natural break in the last NATURAL_BREAK_NOTICE_SECONDS.
    natural_break: bool,
    prompt: Option<Prompt>,
    motion: MotionSnapshot,
    error: Option<String>,
    calendar: Option<CalendarSnapshot>,
}
/// One stretch of time away from the Mac, from the last input until the person is back.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Away {
    seconds: u64,
    break_taken: bool,
}
struct Core {
    settings: Settings,
    due: [Option<u64>; 3],
    prompt: Option<Prompt>,
    paused_until: Option<u64>,
    last_tick: u64,
    /// The last sleep-clock reading and the monotonic time it was taken at.
    last_wall: Option<(u64, u64)>,
    quiet: bool,
    dwell_since: Option<u64>,
    posture_after: u64,
    active_input: bool,
    away: Option<Away>,
    natural_break_until: Option<u64>,
    error: Option<String>,
}
impl Core {
    fn new(settings: Settings, now: u64) -> Self {
        let mut s = Self {
            settings,
            due: [None; 3],
            prompt: None,
            paused_until: None,
            last_tick: now,
            last_wall: None,
            quiet: false,
            dwell_since: None,
            posture_after: now,
            active_input: true,
            away: None,
            natural_break_until: None,
            error: None,
        };
        s.rearm(now);
        s
    }
    fn rearm(&mut self, now: u64) {
        for (i, r) in self.settings.reminders().iter().enumerate() {
            self.due[i] = (!self.settings.quick_controls_paused && r.enabled)
                .then_some(now + u64::from(r.interval_minutes) * 60);
        }
        self.dwell_since = None;
        self.posture_after = now + u64::from(self.settings.posture.cooldown_minutes) * 60;
    }
    fn set_settings(&mut self, s: Settings, now: u64) {
        for (i, (old, new)) in self
            .settings
            .reminders()
            .iter()
            .zip(s.reminders())
            .enumerate()
        {
            if *old != new {
                self.due[i] = new
                    .enabled
                    .then_some(now + u64::from(new.interval_minutes) * 60);
            }
        }
        if self.settings.posture != s.posture {
            self.dwell_since = None;
            self.posture_after = now;
        }
        if self.settings.quiet_hours != s.quiet_hours {
            self.prompt = None;
        }
        let quick_pause_changed = self.settings.quick_controls_paused != s.quick_controls_paused;
        self.settings = s;
        if quick_pause_changed {
            self.prompt = None;
            self.rearm(now);
        }
        if let Some(p) = &self.prompt {
            let disabled = KINDS
                .iter()
                .position(|k| *k == p.kind)
                .map(|i| !self.settings.reminders()[i].enabled)
                .unwrap_or(!self.settings.posture.enabled);
            if disabled && !p.preview {
                self.prompt = None;
            }
        }
    }
    fn open(&mut self, kind: &str, now: u64, preview: bool) {
        self.prompt = Some(Prompt {
            id: uuid::Uuid::new_v4().to_string(),
            kind: kind.into(),
            phase: "ready".into(),
            remaining_seconds: None,
            preview,
            record_offer: false,
            call_app: None,
            deadline: now + READY_SECONDS,
        });
    }
    /// `wall` is the sleep clock (`sleep_clock_now`), `now` the monotonic clock. On macOS
    /// Instant excludes sleep, so the timers already held still while asleep; this only adds
    /// the time away. Only the part of a jump the monotonic clock did not see is sleep: an
    /// awake loop stall moves both clocks, and the tick counts it, once (review round 1,
    /// CR-4). A long sleep is a natural break; a backward jump cannot be measured and rearms.
    fn observe_wall(&mut self, wall: u64, now: u64) {
        if let Some((last, last_now)) = self.last_wall {
            let slept = wall
                .saturating_sub(last)
                .saturating_sub(now.saturating_sub(last_now));
            let clock_moved = if wall < last {
                self.rearm(now);
                true
            } else if slept > 60 {
                self.add_away(slept, 0);
                self.take_natural_break(now);
                true
            } else {
                false
            };
            if clock_moved && !self.prompt.as_ref().is_some_and(|p| p.preview) {
                self.prompt = None;
            }
        }
        self.last_wall = Some((wall, now));
    }
    /// Counts seconds of one stretch away. `already_idle` is how long there had been no input
    /// when the stretch began (the away threshold itself, or nothing for a sleep or a stall).
    fn add_away(&mut self, seconds: u64, already_idle: u64) {
        let away = self.away.get_or_insert(Away {
            seconds: already_idle,
            break_taken: false,
        });
        away.seconds = away.seconds.saturating_add(seconds);
    }
    /// Away for NATURAL_BREAK_SECONDS or more counts as a break: eye rest and move & stretch
    /// start again from full. Water keeps its timer. Applied once per stretch away.
    fn take_natural_break(&mut self, now: u64) {
        if let Some(away) = self
            .away
            .as_mut()
            .filter(|a| a.seconds >= NATURAL_BREAK_SECONDS && !a.break_taken)
        {
            away.break_taken = true;
            for kind in ["break", "eyes"] {
                if self.settings.quick_controls_paused {
                    let i = KINDS.iter().position(|k| *k == kind).unwrap();
                    self.due[i] = None;
                } else {
                    self.rearm_kind(kind, now, false);
                }
            }
        }
    }
    /// Time that did not count: every active-time deadline moves later by the same amount.
    fn hold_timers(&mut self, seconds: u64) {
        for due in self.due.iter_mut().flatten() {
            *due = due.saturating_add(seconds);
        }
        self.posture_after = self.posture_after.saturating_add(seconds);
    }
    #[cfg(test)]
    fn tick(&mut self, now: u64, minute: u16, motion: Option<&MotionSnapshot>) {
        self.tick_with_activity(now, minute, motion, true);
    }
    fn tick_with_activity(
        &mut self,
        now: u64,
        minute: u16,
        motion: Option<&MotionSnapshot>,
        active_input: bool,
    ) {
        self.active_input = active_input;
        let elapsed = now.saturating_sub(self.last_tick);
        let regressed = now < self.last_tick;
        let gap = elapsed > 60 || regressed;
        self.last_tick = now;
        // Timers count active time only. Time away, or a stall the loop slept through, holds
        // every deadline still. Coming back ends the stretch away, as a natural break if long.
        if !active_input || gap {
            self.hold_timers(elapsed);
            self.add_away(elapsed, if active_input { 0 } else { AWAY_AFTER_SECONDS });
        }
        if active_input {
            self.take_natural_break(now);
            if self.away.take().is_some_and(|a| a.break_taken) {
                self.natural_break_until = Some(now + NATURAL_BREAK_NOTICE_SECONDS);
            }
        }
        if self.settings.quick_controls_paused {
            self.prompt = None;
            self.dwell_since = None;
            return;
        }
        let quiet = self.settings.quiet_hours.contains(minute);
        let pause = self.paused_until.is_some_and(|p| p > now);
        let resumed = self.paused_until.is_some() && !pause;
        if resumed {
            self.paused_until = None;
        }
        let rearm = regressed || quiet != self.quiet || resumed;
        if gap || rearm {
            if rearm {
                self.rearm(now);
            }
            if !self
                .prompt
                .as_ref()
                .is_some_and(|p| p.preview || (!active_input && !resumed && !quiet))
            {
                self.prompt = None;
            }
        }
        self.quiet = quiet;
        // Automatic prompts and their exercise timers pause while the user is away.
        // Extend the deadline by elapsed wall time so returning activity resumes the
        // same prompt instead of expiring it invisibly. Manual previews keep running.
        if !active_input && !quiet && !pause && !resumed {
            if let Some(p) = self.prompt.as_mut().filter(|p| !p.preview) {
                p.deadline = p.deadline.saturating_add(elapsed);
                if p.phase == "active" {
                    p.remaining_seconds = Some(p.deadline.saturating_sub(now));
                }
            }
        }
        if let Some(p) = &mut self.prompt {
            if p.phase == "active" && (active_input || p.preview) {
                p.remaining_seconds = Some(p.deadline.saturating_sub(now));
                if now >= p.deadline {
                    p.phase = "complete".into();
                    p.deadline = now + READY_SECONDS;
                    p.remaining_seconds = None;
                }
            } else if now >= p.deadline && (active_input || p.preview) {
                let kind = p.kind.clone();
                let preview = p.preview;
                self.prompt = None;
                if !preview {
                    self.rearm_kind(&kind, now, false);
                }
            }
        }
        if quiet || pause || gap || resumed {
            return;
        }
        if active_input && self.prompt.is_none() {
            if let Some(i) = self.due.iter().position(|d| d.is_some_and(|d| now >= d)) {
                self.coalesce_overdue(now);
                self.open(KINDS[i], now, false);
            }
        }
        let eligible = active_input
            .then_some(motion)
            .flatten()
            .filter(|m| {
                self.settings.posture.enabled && m.status == "ready" && m.calibrated && m.stable
            })
            .and_then(|m| {
                Some(
                    m.relative_pitch_degrees?
                        .abs()
                        .max(m.relative_roll_degrees?.abs()),
                )
            })
            .filter(|a| a.is_finite());
        match eligible {
            Some(angle) if angle >= HEAD_ANGLE_DEGREES => {
                let since = *self.dwell_since.get_or_insert(now);
                if now >= self.posture_after
                    && now.saturating_sub(since) >= u64::from(self.settings.posture.dwell_seconds)
                    && self.prompt.is_none()
                {
                    self.coalesce_overdue(now);
                    self.open("posture", now, false);
                    self.posture_after =
                        now + u64::from(self.settings.posture.cooldown_minutes) * 60;
                    self.dwell_since = None;
                }
            }
            Some(angle) if angle > HEAD_RECOVERY_DEGREES => {}
            _ => self.dwell_since = None,
        }
    }
    fn coalesce_overdue(&mut self, now: u64) {
        for i in 0..self.due.len() {
            if self.due[i].is_some_and(|deadline| now >= deadline) {
                self.rearm_kind(KINDS[i], now, false);
            }
        }
        if self.settings.posture.enabled && now >= self.posture_after {
            self.posture_after = now + u64::from(self.settings.posture.cooldown_minutes) * 60;
        }
    }
    fn rearm_kind(&mut self, kind: &str, now: u64, snooze: bool) {
        if let Some(i) = KINDS.iter().position(|k| *k == kind) {
            let r = self.settings.reminders()[i];
            self.due[i] = r.enabled.then_some(
                now + u64::from(if snooze {
                    r.snooze_minutes
                } else {
                    r.interval_minutes
                }) * 60,
            );
        } else {
            self.posture_after = now
                + u64::from(if snooze {
                    self.settings.posture.snooze_minutes
                } else {
                    self.settings.posture.cooldown_minutes
                }) * 60;
            self.dwell_since = None;
        }
    }
    fn action(&mut self, id: &str, action: &str, now: u64) -> Result<(), String> {
        if ["pause", "resume", "close-preview"].contains(&action) && id.is_empty() {
            match action {
                "pause" => {
                    self.paused_until = Some(now + 3600);
                    self.prompt = None;
                    self.rearm(now);
                }
                "resume" => {
                    self.paused_until = None;
                    self.rearm(now);
                }
                _ => {
                    if self.prompt.as_ref().is_some_and(|p| p.preview) {
                        self.prompt = None;
                    }
                }
            }
            return Ok(());
        }
        // A reminder that is still fading in is not stored; closing it moves that kind to its normal interval.
        if action == "dismiss" && self.prompt.is_none() {
            if let Some(kind) = id.strip_prefix("teaser-") {
                if self.teaser(now).is_some_and(|t| t.id == id) {
                    self.rearm_kind(kind, now, false);
                    return Ok(());
                }
            }
        }
        let p = self
            .prompt
            .as_ref()
            .filter(|p| p.id == id)
            .ok_or("This reminder has expired; use the current reminder")?
            .clone();
        match action {
            "start" if p.phase == "ready" => {
                let duration = KINDS
                    .iter()
                    .position(|k| *k == p.kind)
                    .map(|i| self.settings.reminders()[i].duration_seconds)
                    .unwrap_or(0);
                let q = self.prompt.as_mut().unwrap();
                q.phase = if duration == 0 { "complete" } else { "active" }.into();
                q.deadline = now
                    + if duration == 0 {
                        READY_SECONDS
                    } else {
                        u64::from(duration)
                    };
                q.remaining_seconds = (duration > 0).then_some(u64::from(duration));
            }
            "done" | "snooze" | "dismiss" => {
                if action == "done" && p.phase == "active" {
                    return Err("Finish the countdown before marking this break done".into());
                }
                self.prompt = None;
                if !p.preview {
                    self.rearm_kind(&p.kind, now, action == "snooze");
                }
            }
            _ => return Err("Unsupported reminder action or phase".into()),
        }
        Ok(())
    }
    /// The soonest reminder that is due within the teaser window, shown fading in before it opens.
    /// It is computed per snapshot, never stored, so it cannot be acted on or outlive its due time.
    fn teaser(&self, now: u64) -> Option<Prompt> {
        if self.prompt.is_some() || !self.active_input || self.quiet || self.paused_until.is_some()
        {
            return None;
        }
        let (index, left) = self
            .due
            .iter()
            .enumerate()
            .filter_map(|(i, d)| Some((i, (*d)?.checked_sub(now)?)))
            .filter(|(_, left)| (1..=TEASER_VISIBLE_SECONDS).contains(left))
            .min_by_key(|(_, left)| *left)?;
        Some(Prompt {
            id: format!("teaser-{}", KINDS[index]),
            kind: KINDS[index].into(),
            phase: "teaser".into(),
            remaining_seconds: Some(left),
            preview: false,
            record_offer: false,
            call_app: None,
            deadline: 0,
        })
    }
    fn next_break(&self, now: u64) -> crate::launcher_widgets::Break {
        use crate::launcher_widgets::Break;
        let reminders = self.settings.reminders();
        if !reminders.iter().any(|reminder| reminder.enabled) {
            return Break::Off;
        }
        if self.settings.quick_controls_paused || self.paused_until.is_some() || self.quiet {
            return Break::Paused;
        }
        KINDS
            .iter()
            .zip(&self.due)
            .zip(reminders.iter())
            .filter_map(|((kind, due), reminder)| {
                let left = (*due)?.saturating_sub(now);
                let every = u64::from(reminder.interval_minutes) * 60;
                Some(Break::Due((*kind).into(), left, every))
            })
            .min_by_key(|next| match next {
                Break::Due(_, left, _) => *left,
                _ => u64::MAX,
            })
            .unwrap_or(Break::Off)
    }
    fn snapshot(&self, now: u64, motion: MotionSnapshot) -> Snapshot {
        Snapshot {
            settings: self.settings.clone(),
            presentation: "corner",
            mic_busy: false,
            activity_supported: cfg!(target_os = "macos"),
            paused_remaining_seconds: self.paused_until.map(|t| t.saturating_sub(now)),
            next_due: KINDS
                .iter()
                .enumerate()
                .map(|(i, k)| NextDue {
                    kind: (*k).into(),
                    seconds: if self.quiet || self.paused_until.is_some() {
                        None
                    } else {
                        self.due[i].map(|d| d.saturating_sub(now))
                    },
                })
                .chain(std::iter::once(NextDue {
                    kind: "posture".into(),
                    seconds: if self.quiet
                        || self.paused_until.is_some()
                        || !self.settings.posture.enabled
                    {
                        None
                    } else {
                        Some(self.posture_after.saturating_sub(now))
                    },
                }))
                .collect(),
            away: cfg!(target_os = "macos") && !self.active_input,
            natural_break: self.natural_break_until.is_some_and(|t| now < t),
            prompt: self
                .prompt
                .as_ref()
                .filter(|p| p.preview || self.active_input)
                .cloned()
                .or_else(|| self.teaser(now)),
            motion,
            error: self.error.clone(),
            calendar: None,
        }
    }
}
fn now() -> u64 {
    static ORIGIN: OnceLock<Instant> = OnceLock::new();
    ORIGIN.get_or_init(Instant::now).elapsed().as_secs()
}
fn wall_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
/// Seconds on a clock that keeps counting while the Mac sleeps but never moves with a clock
/// change: macOS CLOCK_MONOTONIC (Instant, `now()`, is CLOCK_UPTIME_RAW and stops in sleep).
/// What it gains over `now()` is sleep, and only sleep (review round 1, QA-10). Elsewhere the
/// wall clock stands in, so there a forward clock change still reads as time away.
fn sleep_clock_now() -> u64 {
    #[cfg(target_os = "macos")]
    {
        let mut time = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        // SAFETY: `time` is a valid, writable timespec for the duration of the call.
        if unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut time) } == 0 {
            return u64::try_from(time.tv_sec).unwrap_or(0);
        }
        0
    }
    #[cfg(not(target_os = "macos"))]
    {
        wall_now()
    }
}
fn minute() -> u16 {
    let t = chrono::Local::now();
    (t.hour() * 60 + t.minute()) as u16
}
fn load(path: &Path) -> (Settings, Option<String>) {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if !meta.is_file() || meta.len() > 16384 {
            return (Settings::default(), Some("Reminder settings must be a regular file under 16 KiB. Review the app-data file and save settings to repair it.".into()));
        }
    }
    interpret_settings_read(fs::read(path))
}
fn interpret_settings_read(read: std::io::Result<Vec<u8>>) -> (Settings, Option<String>) {
    match read {
        Ok(bytes) => {
            if bytes.len() > 16384 {
                return (
                    Settings::default(),
                    Some(
                        "Reminder settings are too large. Save settings to repair the file.".into(),
                    ),
                );
            }
            match serde_json::from_slice::<Settings>(&bytes)
                .and_then(|s| s.validate().map(|_| s).map_err(serde::de::Error::custom))
            {
                Ok(s) => (s, None),
                Err(_) => (
                    Settings::default(),
                    Some(
                        "Reminder settings are invalid. Review and save settings to repair them."
                            .into(),
                    ),
                ),
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (Settings::default(), None),
        Err(_) => (
            Settings::default(),
            Some("Cannot read reminder settings. Check OfficeKit app-data permissions.".into()),
        ),
    }
}
fn save(path: &Path, s: &Settings) -> Result<(), String> {
    s.validate()?;
    let bytes = serde_json::to_vec(s).map_err(|_| "Cannot encode reminder settings")?;
    if bytes.len() > 16384 {
        return Err("Reminder settings exceed 16 KiB; select fewer calendars".into());
    }
    let parent = path.parent().ok_or("Missing settings directory")?;
    fs::create_dir_all(parent)
        .map_err(|_| "Cannot create reminder settings directory; check permissions")?;
    let tmp = parent.join(format!(".ergonomics-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&tmp)
            .map_err(|_| "Cannot write reminder settings; check app-data permissions")?;
        file.write_all(&bytes)
            .map_err(|_| "Cannot write reminder settings")?;
        file.sync_all()
            .map_err(|_| "Cannot flush reminder settings")?;
        fs::rename(&tmp, path)
            .map_err(|_| "Cannot replace reminder settings; check app-data permissions")?;
        Ok(())
    })();
    let _ = fs::remove_file(&tmp);
    result
}
pub struct Runtime {
    core: Arc<Mutex<Core>>,
    delivery: Arc<Mutex<()>>,
    path: Option<PathBuf>,
    stop: Arc<AtomicBool>,
    motion_enabled: AtomicBool,
    calendar: Arc<Mutex<CalendarCore>>,
    /// None until the companion page reports; Some(empty) means nothing in the window takes clicks.
    companion_hit_areas: Mutex<Option<Vec<HitRect>>>,
}
fn authorize<R: TauriRuntime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    if !crate::ergonomics_access::profile_enabled(env!("OFFICEKIT_RELEASE_PROFILE"))
        || !["main", "ergonomics"].contains(&window.label())
    {
        return Err("Ergonomics is not available in this build".into());
    }
    Ok(())
}
fn authorize_main<R: TauriRuntime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    authorize(window)?;
    if window.label() != "main" {
        return Err("Open reminder settings in the main OfficeKit window".into());
    }
    Ok(())
}
fn authorize_quick_controls<R: TauriRuntime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    if window.label() == "quick-controls" {
        Ok(())
    } else {
        Err("This action is only available from OfficeKit Quick Controls".into())
    }
}
/// The reminder card: a 380 x 240 pt window holding the mascot and the text (approved 2026-12-05).
const COMPANION_WIDTH: f64 = 380.0;
const COMPANION_HEIGHT: f64 = 240.0;
/// The side presentation's column, in logical pixels.
const SIDE_WIDTH: f64 = 380.0;
/// The upcoming-break pill's window, in logical pixels: wide enough for "Stretch break in 10:00" and ✕ with room to
/// spare, the pill centred in it. Only the pill takes clicks (it reports its own box as the hit area).
const PILL_WINDOW_WIDTH: f64 = 320.0;
/// 64 pt: the 34 pt pill 8 pt from the top, and its 16 pt shadow below it.
const PILL_WINDOW_HEIGHT: f64 = 64.0;
/// The window box last applied to the companion (x, y, width, height in physical pixels).
static COMPANION_BOX: std::sync::Mutex<Option<(i32, i32, u32, u32)>> = std::sync::Mutex::new(None);
/// The corner the card was last placed under; saved positions are only written and used for it.
static COMPANION_CORNER: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
static COMPANION_MOVE_SAVER: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Saves where the card is dragged to, once per run, so the next reminder opens there.
fn track_companion_position<R: TauriRuntime>(window: &tauri::WebviewWindow<R>, app: &AppHandle<R>) {
    use std::sync::atomic::Ordering;
    if COMPANION_MOVE_SAVER.swap(true, Ordering::SeqCst) {
        return;
    }
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Moved(position) = event {
            let corner = COMPANION_CORNER
                .lock()
                .map(|c| c.clone())
                .unwrap_or_default();
            if corner.is_empty() {
                return;
            }
            let _ = companion_position::save(
                &dir,
                &companion_position::SavedPosition {
                    x: position.x,
                    y: position.y,
                    corner,
                },
            );
        }
    });
}

/// The pill's window box (physical pixels): centred in the display's work area, at its top edge, just under the menu bar.
fn pill_box(work_x: i32, work_y: i32, work_width: u32, scale: f64) -> (i32, i32, u32, u32) {
    let width = (PILL_WINDOW_WIDTH * scale).round() as u32;
    let height = (PILL_WINDOW_HEIGHT * scale).round() as u32;
    (
        work_x + (work_width.saturating_sub(width) / 2) as i32,
        work_y,
        width,
        height,
    )
}
fn corner_position(
    corner: &str,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
) -> (i32, i32) {
    let window_width = (COMPANION_WIDTH * scale).round() as i64;
    let window_height = (COMPANION_HEIGHT * scale).round() as i64;
    let inset = (16.0 * scale).round() as i64;
    let dx = if corner.ends_with("right") {
        (i64::from(width) - window_width - inset).max(0)
    } else {
        inset
    };
    let dy = if corner.starts_with("bottom") {
        (i64::from(height) - window_height - inset).max(0)
    } else {
        inset
    };
    (
        (i64::from(x) + dx).clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        (i64::from(y) + dy).clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
    )
}
const COMPANION_HIDE_REOPEN_GRACE: Duration = Duration::from_secs(15);
/// A press can be answered by a reopen much later than the hide (for example when the countdown
/// ends a break), so presses are remembered for longer than hides.
const COMPANION_PRESS_REOPEN_GRACE: Duration = Duration::from_secs(30);
static LAST_COMPANION_HIDE: Mutex<Option<Instant>> = Mutex::new(None);
static LAST_COMPANION_PRESS: Mutex<Option<Instant>> = Mutex::new(None);
/// Any press on the mascot (close, Done, Start, End early) activates OfficeKit, and macOS may
/// report the resulting reopen after the mascot has hidden, so the press itself starts the grace period.
pub fn note_companion_press() {
    for last in [&LAST_COMPANION_HIDE, &LAST_COMPANION_PRESS] {
        if let Ok(mut pressed) = last.lock() {
            *pressed = Some(Instant::now());
        }
    }
}
fn within(last: &Mutex<Option<Instant>>, grace: Duration) -> bool {
    last.lock()
        .ok()
        .and_then(|at| *at)
        .is_some_and(|at| at.elapsed() < grace)
}
/// Hiding the mascot can make macOS report an app reopen with no visible windows;
/// that must not pop the main window open.
/// A click on the mascot activates the app, and macOS reports that as a reopen before the
/// mascot has hidden. While the mascot is on screen a reopen is therefore never a request
/// for the main window.
pub fn companion_visible<R: TauriRuntime>(app: &AppHandle<R>) -> bool {
    app.get_webview_window("ergonomics")
        .is_some_and(|window| window.is_visible().unwrap_or(false))
}
pub fn companion_hid_recently() -> bool {
    within(&LAST_COMPANION_HIDE, COMPANION_HIDE_REOPEN_GRACE)
        || within(&LAST_COMPANION_PRESS, COMPANION_PRESS_REOPEN_GRACE)
}
/// A rectangle of the companion window in CSS pixels, measured from the window's top-left corner.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct HitRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
/// Enough tiles for a full-screen reminder on a large display: a 2000 px tile per side (see assets/ergonomics-hit-tiles.js).
const MAX_HIT_AREAS: usize = 16;
const MAX_HIT_SIDE: f64 = 2000.0;
pub fn validate_hit_areas(rects: &[HitRect]) -> Result<(), String> {
    if rects.len() > MAX_HIT_AREAS {
        return Err("Too many reminder click areas".into());
    }
    for r in rects {
        let finite = [r.x, r.y, r.width, r.height].iter().all(|v| v.is_finite());
        let inside = r.x >= 0.0
            && r.y >= 0.0
            && r.width > 0.0
            && r.width <= MAX_HIT_SIDE
            && r.height > 0.0
            && r.height <= MAX_HIT_SIDE;
        if !finite || !inside {
            return Err("Reminder click area is outside the companion window".into());
        }
    }
    Ok(())
}
/// Whether a window-local point lies inside any reported area (left and top edges inclusive).
pub fn point_in_hit_areas(x: f64, y: f64, rects: &[HitRect]) -> bool {
    rects
        .iter()
        .any(|r| x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)
}
/// The window ignores the mouse only when the cursor is outside reported areas. Before the page reports, or
/// without a cursor reading, it stays clickable so the Close button can always be reached. An empty report
/// means nothing is shown that takes clicks, so the whole window lets them through.
pub fn companion_should_ignore(cursor: Option<(f64, f64)>, rects: Option<&[HitRect]>) -> bool {
    match (cursor, rects) {
        (Some((x, y)), Some(rects)) => !point_in_hit_areas(x, y, rects),
        _ => false,
    }
}
/// Converts the cursor to CSS pixels (points) in the window. On macOS the cursor comes in points times the
/// primary display's scale and the window origin in points times its own display's scale, so each is divided
/// by its own scale before they are compared; the two differ when the window is on another display. A scale
/// that cannot be used gives no point.
pub fn window_local_point(
    cursor: (f64, f64),
    cursor_scale: f64,
    origin: (i32, i32),
    origin_scale: f64,
) -> Option<(f64, f64)> {
    let usable = |scale: f64| scale.is_finite() && scale > 0.0;
    if !usable(cursor_scale) || !usable(origin_scale) {
        return None;
    }
    Some((
        cursor.0 / cursor_scale - f64::from(origin.0) / origin_scale,
        cursor.1 / cursor_scale - f64::from(origin.1) / origin_scale,
    ))
}
/// Only one pointer loop runs; it exits when the companion window is gone.
static COMPANION_POINTER_LOOP: AtomicBool = AtomicBool::new(false);
/// Bumped for each new companion window, so the loop never trusts a state it applied to an earlier one.
static COMPANION_GENERATION: AtomicU64 = AtomicU64::new(0);
const COMPANION_POINTER_INTERVAL: Duration = Duration::from_millis(50);
fn companion_cursor<R: TauriRuntime>(window: &tauri::WebviewWindow<R>) -> Option<(f64, f64)> {
    let cursor = window.cursor_position().ok()?;
    let origin = window.outer_position().ok()?;
    let window_scale = window.scale_factor().ok()?;
    // macOS (tao) scales the cursor by the primary display; elsewhere the cursor and the origin are both raw
    // desktop pixels, so both use the window's scale.
    #[cfg(target_os = "macos")]
    let cursor_scale = window.primary_monitor().ok()??.scale_factor();
    #[cfg(not(target_os = "macos"))]
    let cursor_scale = window_scale;
    let local = window_local_point(
        (cursor.x, cursor.y),
        cursor_scale,
        (origin.x, origin.y),
        window_scale,
    )?;
    Some(local)
}
fn start_companion_pointer_loop<R: TauriRuntime>(app: &AppHandle<R>) {
    if !COMPANION_POINTER_LOOP.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        std::thread::spawn(move || companion_pointer_loop(app));
    }
}
fn companion_pointer_loop<R: TauriRuntime>(app: AppHandle<R>) {
    // What this loop last applied, and to which window generation.
    let mut applied: Option<(u64, bool)> = None;
    loop {
        // Read before the window: a window built after this read has a newer generation, so it is set again.
        let generation = COMPANION_GENERATION.load(Ordering::SeqCst);
        match app.get_webview_window("ergonomics") {
            Some(window) => {
                let rects = app
                    .try_state::<Runtime>()
                    .and_then(|state| {
                        state
                            .companion_hit_areas
                            .lock()
                            .ok()
                            .map(|rects| rects.clone())
                    })
                    .flatten();
                let ignore = companion_should_ignore(companion_cursor(&window), rects.as_deref());
                if applied != Some((generation, ignore))
                    && window.set_ignore_cursor_events(ignore).is_ok()
                {
                    applied = Some((generation, ignore));
                }
            }
            None => {
                applied = None;
                COMPANION_POINTER_LOOP.store(false, Ordering::SeqCst);
                // A window may have been built while this loop was stopping; keep going only if no other loop took over.
                if app.get_webview_window("ergonomics").is_none()
                    || COMPANION_POINTER_LOOP.swap(true, Ordering::SeqCst)
                {
                    return;
                }
            }
        }
        std::thread::sleep(COMPANION_POINTER_INTERVAL);
    }
}
fn authorize_companion<R: TauriRuntime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    authorize(window)?;
    if window.label() != "ergonomics" {
        return Err("Reminder click areas come from the reminder companion".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn ergonomics_companion_hit_areas<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, Runtime>,
    rects: Vec<HitRect>,
) -> Result<(), String> {
    authorize_companion(&window)?;
    validate_hit_areas(&rects)?;
    *state
        .companion_hit_areas
        .lock()
        .map_err(|_| "Reminder scheduler unavailable")? = Some(rects);
    Ok(())
}
/// The saved-meeting card (approved mock meeting-saved-popup, 2026-12-16) uses the reminder's size and corner,
/// on the screen the card's window is on. A spot the reminder was dragged to is not reused.
pub(crate) fn place_in_reminder_corner<R: TauriRuntime>(
    app: &AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    let corner = app
        .try_state::<Runtime>()
        .and_then(|state| {
            state
                .core
                .lock()
                .ok()
                .map(|core| core.settings.corner.clone())
        })
        .unwrap_or_else(|| "bottom-right".into());
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or(window.primary_monitor().ok().flatten())
        .ok_or("Cannot locate a display for the meeting card")?;
    let area = monitor.work_area();
    let (x, y) = corner_position(
        &corner,
        area.position.x,
        area.position.y,
        area.size.width,
        area.size.height,
        monitor.scale_factor(),
    );
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|_| "Cannot position the meeting card".to_string())
}
pub(crate) const CARD_WIDTH: f64 = COMPANION_WIDTH;
pub(crate) const CARD_HEIGHT: f64 = COMPANION_HEIGHT;
/// Shows a card window like a reminder: in front, without taking focus from the app in use.
pub(crate) fn show_card<R: TauriRuntime>(
    app: &AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    show_without_activation(app, window)
}
fn view<R: TauriRuntime>(app: &AppHandle<R>, s: &Snapshot) -> Result<(), String> {
    // "Off" while the microphone is in use hides the break reminders for that time. Meeting and call prompts
    // are not breaks, so they still show (the call recording offer must not be lost).
    let quiet = wellness_hidden(s);
    if s.prompt.is_some()
        && !quiet
        && app
            .get_webview_window(crate::meeting_result::LABEL)
            .is_some()
    {
        // The saved-meeting card holds the reminder corner; a reminder waits until it is closed, then shows on
        // the next tick (approved mock meeting-saved-popup, 2026-12-16).
        if let Some(w) = app.get_webview_window("ergonomics") {
            let _ = w.hide();
        }
        return Ok(());
    }
    if s.prompt.is_none() || quiet {
        if let Some(w) = app.get_webview_window("ergonomics") {
            if let Ok(mut hidden) = LAST_COMPANION_HIDE.lock() {
                *hidden = Some(Instant::now());
            }
            // Closed like the speech coach panel: the window is destroyed, not kept hidden, so macOS has no
            // leftover window to activate or reopen the app around. The next reminder builds a fresh one.
            w.destroy().map_err(|_| "Cannot close reminder companion")?;
        }
        return Ok(());
    }
    if app.get_webview_window("ergonomics").is_none() {
        // A new companion starts clickable and waits for its page to report its click areas.
        COMPANION_GENERATION.fetch_add(1, Ordering::SeqCst);
        // A new window has its own size, so the box it was last given is forgotten.
        if let Ok(mut last) = COMPANION_BOX.lock() {
            *last = None;
        }
        if let Some(state) = app.try_state::<Runtime>() {
            if let Ok(mut rects) = state.companion_hit_areas.lock() {
                *rects = None;
            }
        }
    }
    let w = match app.get_webview_window("ergonomics") {
        Some(w) => w,
        None => tauri::WebviewWindowBuilder::new(
            app,
            "ergonomics",
            tauri::WebviewUrl::App("assets/ergonomics-companion.html".into()),
        )
        .title("OfficeKit companion")
        .inner_size(COMPANION_WIDTH, COMPANION_HEIGHT)
        .transparent(true)
        .shadow(false)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        // Reminders, including the Record and Coach me offer on a call, stay out of screen shares.
        .content_protected(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .focusable(true)
        // The bubble is shown without activating OfficeKit, so the first click must reach its buttons
        // instead of only activating the app.
        .accept_first_mouse(true)
        .build()
        .map_err(|_| "Cannot create reminder companion")?,
    };
    track_companion_position(&w, app);
    start_companion_pointer_loop(app);
    let monitor = w
        .current_monitor()
        .map_err(|_| "Cannot locate companion display")?
        .or(w
            .primary_monitor()
            .map_err(|_| "Cannot locate primary display")?);
    if let Some(m) = monitor {
        let a = m.work_area();
        let scale = m.scale_factor();
        let style = s.presentation;
        // Only the corner card remembers where it was dragged; the full and side presentations are always placed.
        if let Ok(mut corner) = COMPANION_CORNER.lock() {
            *corner = if style == "corner" {
                s.settings.corner.clone()
            } else {
                String::new()
            };
        }
        let origin = m.position();
        let full = m.size();
        let target: (i32, i32, u32, u32) = match style {
            // Full screen covers the whole display, menu bar included.
            "full" => (origin.x, origin.y, full.width, full.height),
            // The upcoming-break pill sits just under the menu bar, centred (approved mock
            // break-fullscreen-countdown, 2026-12-29).
            "pill" => pill_box(a.position.x, a.position.y, a.size.width, scale),
            // Side is a full-height column on the right edge.
            "side" => {
                let width = (SIDE_WIDTH * scale).round() as u32;
                (
                    origin.x + full.width as i32 - width as i32,
                    origin.y,
                    width,
                    full.height,
                )
            }
            _ => {
                // A spot the card was dragged to is used only if it still sits on a screen and the corner has not changed.
                let width = (COMPANION_WIDTH * scale).round() as u32;
                let height = (COMPANION_HEIGHT * scale).round() as u32;
                let screens: Vec<(i32, i32, u32, u32)> = w
                    .available_monitors()
                    .unwrap_or_default()
                    .iter()
                    .map(|screen| {
                        (
                            screen.position().x,
                            screen.position().y,
                            screen.size().width,
                            screen.size().height,
                        )
                    })
                    .collect();
                let saved = app
                    .path()
                    .app_data_dir()
                    .ok()
                    .and_then(|dir| companion_position::load(&dir))
                    .filter(|saved| saved.corner == s.settings.corner)
                    .filter(|saved| {
                        companion_position::fits_on_screen(
                            saved.x, saved.y, width, height, &screens,
                        )
                    });
                let (x, y) = match saved {
                    Some(saved) => (saved.x, saved.y),
                    None => corner_position(
                        &s.settings.corner,
                        a.position.x,
                        a.position.y,
                        a.size.width,
                        a.size.height,
                        scale,
                    ),
                };
                (x, y, width, height)
            }
        };
        // The window is resized and moved only when its box changes, not on every tick.
        if let Ok(mut last) = COMPANION_BOX.lock() {
            if *last != Some(target) {
                w.set_size(tauri::PhysicalSize::new(target.2, target.3))
                    .map_err(|_| "Cannot size reminder companion")?;
                w.set_position(tauri::PhysicalPosition::new(target.0, target.1))
                    .map_err(|_| "Cannot position reminder companion")?;
                *last = Some(target);
            }
        }
    }
    if !w
        .is_visible()
        .map_err(|_| "Cannot read companion window state")?
    {
        show_without_activation(app, &w)?;
    } else {
        note_front_app_while_shown(app);
    }
    Ok(())
}
#[cfg(all(target_os = "macos", not(test)))]
fn show_without_activation<R: TauriRuntime>(
    app: &AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    // Tauri show() maps to makeKeyAndOrderFront on macOS. orderFrontRegardless
    // displays the reminder without changing the user's active application.
    //
    // The window must stay the NSWindow tao created. Switching its class to NSPanel at runtime
    // (object_setClass) made AppKit raise an NSException about 20 minutes after launch, which
    // unwound into Rust and aborted the app (2026-12-04; see the regression tests below). Every AppKit call on
    // this path runs inside an Objective-C exception guard, so an exception skips the reminder
    // instead of ending the process.
    let window = window.clone();
    app.run_on_main_thread(move || {
        remember_frontmost_app();
        if let Ok(pointer) = window.ns_window() {
            let address = pointer as usize;
            let shown = guard_appkit(move || unsafe {
                let ns_window = &*(address as *const objc2_app_kit::NSWindow);
                // Ask AppKit for a non-activating panel style, so a click on a reminder button does not
                // raise OfficeKit's main window. The class stays NSWindow (see above); the style bit is
                // set on every show, which is harmless once it is already there.
                let style =
                    ns_window.styleMask() | objc2_app_kit::NSWindowStyleMask::NonactivatingPanel;
                ns_window.setStyleMask(style);
                ns_window.orderFrontRegardless();
            });
            if let Err(reason) = shown {
                eprintln!("OfficeKit reminder companion was not shown: {reason}");
            }
        }
    })
    .map_err(|_| "Cannot display reminder companion".into())
}
/// The app the user is in while a reminder (or the Live Workspace) is on screen. Pressing a reminder button
/// activates OfficeKit, which raises its main window (owner report 2026-12-01); after the press the user's
/// app is brought back, so the main window stays where it was. 0 means OfficeKit itself: nothing to bring back.
static PREVIOUS_FRONT_PID: AtomicI32 = AtomicI32::new(0);
/// Records the app in front. `fresh` is the moment the window appears: the app in front is taken as it is, 0 when
/// it is OfficeKit, so a person working in OfficeKit stays there and no app from an older reminder comes back.
/// Later ticks only ever take another app, never OfficeKit, because a press puts OfficeKit in front.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn record_front_app(front: i32, own: i32, fresh: bool) {
    let other = front > 0 && front != own;
    if other {
        PREVIOUS_FRONT_PID.store(front, Ordering::SeqCst);
    } else if fresh {
        PREVIOUS_FRONT_PID.store(0, Ordering::SeqCst);
    }
}
/// A window appearing right after a press on a reminder (Coach me opening the Live Workspace, the next prompt
/// after ✕) finds OfficeKit in front only because of that press, so it keeps the app the person was in rather
/// than recording "none" (CodeRabbit on #131: Coach me, then Done, left OfficeKit in front).
const PRESS_KEEPS_APP: Duration = Duration::from_secs(5);
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn record_on_appearance(front: i32, own: i32, pressed_recently: bool) {
    // Only a read that saw OfficeKit in front keeps the app; a failed read (front 0) always records none.
    record_front_app(front, own, !pressed_recently || front <= 0);
}
#[cfg(all(target_os = "macos", not(test)))]
fn read_front_app() -> (i32, i32) {
    let apps = guard_appkit(|| {
        let workspace = objc2_app_kit::NSWorkspace::sharedWorkspace();
        let own = objc2_app_kit::NSRunningApplication::currentApplication().processIdentifier();
        let front = workspace
            .frontmostApplication()
            .map(|app| app.processIdentifier())
            .unwrap_or(0);
        (front, own)
    });
    // A failed read counts as "no other app": on appearance that records none, so no stale app comes back.
    apps.unwrap_or((0, 0))
}
/// Called when a reminder window or the Live Workspace appears.
#[cfg(all(target_os = "macos", not(test)))]
pub(crate) fn remember_frontmost_app() {
    let (front, own) = read_front_app();
    record_on_appearance(front, own, within(&LAST_COMPANION_PRESS, PRESS_KEEPS_APP));
}
#[cfg(all(target_os = "macos", not(test)))]
fn refresh_frontmost_app() {
    let (front, own) = read_front_app();
    record_front_app(front, own, false);
}
#[cfg(any(not(target_os = "macos"), test))]
pub(crate) fn remember_frontmost_app() {}
#[cfg(any(not(target_os = "macos"), test))]
fn refresh_frontmost_app() {}
/// The app to bring back after a press. It is kept, not used up: a reminder takes more than one press (Start
/// break, then ✕ or Done when the countdown ends), and each press activates OfficeKit. When the first press cleared
/// it, the second had nothing to return to and left OfficeKit's window in front (owner report 2026-12-29).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn previous_app_for_return() -> i32 {
    PREVIOUS_FRONT_PID.load(Ordering::SeqCst)
}
/// While a reminder is on screen, the app in front is noted every tick (OfficeKit itself never is), so a press
/// returns to the app the person is using now, not the one they used when the reminder appeared.
fn note_front_app_while_shown<R: TauriRuntime>(app: &AppHandle<R>) {
    let _ = app.run_on_main_thread(refresh_frontmost_app);
}
/// Brings back the app the person was using (see `PREVIOUS_FRONT_PID`), if it is still running.
#[cfg(all(target_os = "macos", not(test)))]
pub(crate) fn return_to_previous_app<R: TauriRuntime>(app: &AppHandle<R>) {
    let pid = previous_app_for_return();
    if pid <= 0 {
        return;
    }
    let _ = app.run_on_main_thread(move || {
        let result = guard_appkit(move || {
            if let Some(previous) =
                objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(pid)
            {
                previous
                    .activateWithOptions(objc2_app_kit::NSApplicationActivationOptions::empty());
            }
        });
        if let Err(reason) = result {
            eprintln!("OfficeKit could not return to the previous app: {reason}");
        }
    });
}
#[cfg(any(not(target_os = "macos"), test))]
pub(crate) fn return_to_previous_app<R: TauriRuntime>(_app: &AppHandle<R>) {}
/// Runs AppKit work so that an Objective-C exception becomes an error instead of unwinding into
/// Rust, where it aborts the process.
#[cfg(target_os = "macos")]
pub(crate) fn guard_appkit<T>(work: impl FnOnce() -> T) -> Result<T, String> {
    objc2::exception::catch(std::panic::AssertUnwindSafe(work)).map_err(|exception| {
        exception
            .map(|e| format!("AppKit exception: {e:?}"))
            .unwrap_or_else(|| "AppKit exception".to_string())
    })
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn guard_appkit<T>(work: impl FnOnce() -> T) -> Result<T, String> {
    Ok(work())
}
/// Actions that leave the user in OfficeKit on purpose: Record and Coach show OfficeKit's
/// recorder, so the previous app is not brought back for them.
fn returns_to_previous_app(original_action: &str) -> bool {
    !matches!(original_action, "record" | "coach")
}
#[cfg(any(not(target_os = "macos"), test))]
fn show_without_activation<R: TauriRuntime>(
    _app: &AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    window
        .show()
        .map_err(|_| "Cannot display reminder companion".into())
}
fn publish<R: TauriRuntime>(app: &AppHandle<R>, s: &Snapshot) {
    let _ = app.emit_to("main", "ergonomics:state", s);
}
fn current(r: &Runtime) -> Result<Snapshot, String> {
    let m = headphone_motion::snapshot();
    let c = r
        .core
        .lock()
        .map_err(|_| "Reminder scheduler unavailable")?;
    let calendar = r
        .calendar
        .lock()
        .map_err(|_| "Calendar reminders unavailable")?;
    Ok(with_calendar(
        c.snapshot(now(), m),
        &calendar,
        wall_now(),
        minute(),
    ))
}
/// The reminder that comes next, for the launcher's widget.
pub fn next_break<R: TauriRuntime>(app: &AppHandle<R>) -> crate::launcher_widgets::Break {
    use crate::launcher_widgets::Break;
    let Some(core) = app
        .try_state::<Runtime>()
        .and_then(|runtime| runtime.core.lock().ok().map(|core| core.next_break(now())))
    else {
        return Break::Off;
    };
    core
}
fn with_calendar(snapshot: Snapshot, calendar: &CalendarCore, wall: u64, minute: u16) -> Snapshot {
    let mic_busy = MIC_BUSY.load(Ordering::Relaxed);
    let mic_unknown = MIC_UNKNOWN.load(Ordering::Relaxed);
    // The prompt rules need to know whether the microphone is busy, so it is set before they run.
    let mut snapshot = Snapshot {
        mic_busy,
        ..snapshot
    };
    snapshot = with_prompts(snapshot, calendar, wall, minute);
    snapshot.presentation = prompt_presentation(
        snapshot.prompt.as_ref(),
        &snapshot.settings,
        mic_busy,
        mic_unknown,
    );
    snapshot
}

/// How the current prompt is shown. Only the break reminders take the full screen or the side panel. A meeting or
/// call prompt stays a corner card, because it is about something happening now and is not a break. The warning
/// before a break (the teaser) is the small pill under the menu bar in every style, so nothing is covered while
/// the person works (owner, 2026-12-29).
fn prompt_presentation(
    prompt: Option<&Prompt>,
    settings: &Settings,
    mic_busy: bool,
    mic_unknown: bool,
) -> &'static str {
    match prompt {
        Some(p) if matches!(p.kind.as_str(), "meeting" | "call") => "corner",
        Some(p) if p.phase == "teaser" => "pill",
        _ => wellness_presentation(settings, mic_busy, mic_unknown),
    }
}

fn with_prompts(
    mut snapshot: Snapshot,
    calendar: &CalendarCore,
    wall: u64,
    minute: u16,
) -> Snapshot {
    let state = calendar.snapshot(&snapshot.settings.meetings, wall);
    let reminders_on = snapshot.paused_remaining_seconds.is_none()
        && !snapshot.settings.quiet_hours.contains(minute);
    let hidden_wellness = wellness_hidden(&snapshot);
    if reminders_on || state.preview {
        if let Some(event) = state.selected_event.as_ref().filter(|event| {
            let left = event.start.saturating_sub(wall);
            // The meeting fades in from 30 to 5 minutes out. It is hidden while too faint to see,
            // and it waits while a wellness reminder is on screen, until the last 5 minutes.
            state.preview
                || left <= MEETING_VISIBLE_SECONDS
                    && (left <= MEETING_FULL_SECONDS
                        || snapshot.prompt.as_ref().is_none_or(|p| p.phase == "teaser")
                        || hidden_wellness)
        }) {
            snapshot.prompt = Some(Prompt {
                id: event.id.clone(),
                kind: "meeting".into(),
                phase: if event.start <= wall {
                    "starting"
                } else {
                    "ready"
                }
                .into(),
                remaining_seconds: Some(event.start.saturating_sub(wall)),
                preview: state.preview,
                record_offer: !state.preview
                    && event.start <= wall
                    && snapshot.settings.meetings.offer_recording
                    && !calendar.recording(),
                call_app: None,
                deadline: 0,
            });
        }
    }
    // A call with no invite: a call app holds the microphone. It waits for a wellness reminder
    // that is on screen, and never replaces a meeting reminder.
    if reminders_on
        && snapshot.settings.meetings.offer_recording
        && !calendar.recording()
        && snapshot
            .prompt
            .as_ref()
            .is_none_or(|p| (p.phase == "teaser" || hidden_wellness) && p.kind != "meeting")
    {
        if let Some(offer) = calendar.call_offer(wall) {
            snapshot.prompt = Some(Prompt {
                id: offer.id,
                kind: "call".into(),
                phase: "ready".into(),
                remaining_seconds: None,
                preview: false,
                record_offer: true,
                call_app: offer.app,
                deadline: 0,
            });
        }
    }
    snapshot.calendar = Some(state);
    snapshot
}
#[cfg(target_os = "macos")]
fn native_activity_active() -> bool {
    // Hardware keyboard, mouse and trackpad only: events that apps generate do not count.
    let (keyboard_idle, mic_idle) = unsafe {
        (
            officekit_user_hardware_idle_seconds(),
            officekit_dictation_voice_activity_age_seconds(),
        )
    };
    activity_active(keyboard_idle, mic_idle)
}
fn activity_active(keyboard_idle: f64, mic_idle: f64) -> bool {
    input_age_is_recent(keyboard_idle) || input_age_is_recent(mic_idle)
}
fn input_age_is_recent(seconds: f64) -> bool {
    seconds.is_finite() && (0.0..=AWAY_AFTER_SECONDS as f64).contains(&seconds)
}
#[cfg(not(target_os = "macos"))]
fn native_activity_active() -> bool {
    false
}
#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn officekit_user_hardware_idle_seconds() -> f64;
    fn officekit_dictation_voice_activity_age_seconds() -> f64;
}
pub fn start<R: TauriRuntime>(app: &AppHandle<R>) {
    let path = app
        .path()
        .app_data_dir()
        .ok()
        .map(|p| p.join("ergonomics-v1.json"));
    start_with_profile_and_path(app, env!("OFFICEKIT_RELEASE_PROFILE"), path);
}
fn start_with_profile_and_path<R: TauriRuntime>(
    app: &AppHandle<R>,
    profile: &str,
    path: Option<PathBuf>,
) {
    if !crate::ergonomics_access::profile_enabled(profile) {
        return;
    }
    let (settings, mut error) = match &path {
        Some(path) => load(path),
        None => (Settings::default(),Some("Cannot locate OfficeKit app-data directory. Check app-data permissions and restart OfficeKit.".into())),
    };
    let needs_motion_reset = settings.posture.enabled;
    let settings = safe_restart_settings(settings);
    if needs_motion_reset {
        if let Some(path) = &path {
            if let Err(message) = save(path, &settings) {
                error = Some(message);
            }
        }
    }
    let mut c = Core::new(settings, now());
    c.error = error;
    let core = Arc::new(Mutex::new(c));
    let delivery = Arc::new(Mutex::new(()));
    let stop = Arc::new(AtomicBool::new(false));
    let calendar = Arc::new(Mutex::new(CalendarCore::default()));
    app.manage(Runtime {
        core: core.clone(),
        delivery: delivery.clone(),
        path,
        stop: stop.clone(),
        motion_enabled: AtomicBool::new(false),
        calendar: calendar.clone(),
        companion_hit_areas: Mutex::new(None),
    });
    // EventKit work never runs under the scheduler/delivery mutex or on the UI thread.
    let calendar_core = core.clone();
    let calendar_stop = stop.clone();
    let calendar_cache = calendar.clone();
    std::thread::spawn(move || {
        while !calendar_stop.load(Ordering::Relaxed) {
            let enabled = calendar_core
                .lock()
                .map(|c| c.settings.meetings.enabled)
                .unwrap_or(false);
            if enabled {
                let feed = meeting_calendar::read(true);
                // A disable while EventKit is running must discard the result.
                if let Ok(c) = calendar_core.lock() {
                    if let Ok(mut cache) = calendar_cache.lock() {
                        if c.settings.meetings.enabled {
                            cache.replace(feed, wall_now());
                        } else {
                            cache.clear();
                        }
                    }
                }
            }
            for _ in 0..10 {
                if calendar_stop.load(Ordering::Relaxed) {
                    return;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
        }
    });
    let app = app.clone();
    std::thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            if let Ok(_delivery) = delivery.lock() {
                let m = headphone_motion::snapshot();
                // Which app holds the microphone is read only while the offer is on, and outside
                // every lock.
                let offer_calls = core
                    .lock()
                    .map(|c| c.settings.meetings.offer_recording)
                    .unwrap_or(false);
                let call = if offer_calls {
                    call_detect::current_call()
                } else {
                    None
                };
                // Any app but OfficeKit holding the microphone keeps the full-screen reminder off. This reads bundle ids
                // only, and the rule needs it even when the record offer is off; no audio is opened.
                match call_detect::microphone_in_use() {
                    Some(busy) => {
                        MIC_UNKNOWN.store(false, Ordering::Relaxed);
                        MIC_BUSY.store(busy, Ordering::Relaxed);
                    }
                    None => {
                        MIC_UNKNOWN.store(true, Ordering::Relaxed);
                        MIC_BUSY.store(false, Ordering::Relaxed);
                    }
                }
                let recording = offer_calls && recording_active(&app);
                // Coach me ends with the call whether or not the record offer is on, so it reads the
                // call itself rather than the offer-gated value above.
                coach_call_tick(&app);
                meeting_call_tick(&app);
                let s = if let Ok(mut c) = core.lock() {
                    let monotonic = now();
                    c.observe_wall(sleep_clock_now(), monotonic);
                    c.tick_with_activity(monotonic, minute(), Some(&m), native_activity_active());
                    calendar.lock().ok().map(|mut calendar| {
                        calendar.observe_call(call, recording, wall_now());
                        with_calendar(c.snapshot(monotonic, m), &calendar, wall_now(), minute())
                    })
                } else {
                    None
                };
                if let Some(s) = s {
                    if view(&app, &s).is_err() {
                        if let Ok(mut c) = core.lock() {
                            c.error = Some("Cannot show reminder companion. Restart OfficeKit and try Preview again.".into());
                        }
                    }
                    publish(&app, &s);
                }
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}
pub fn shutdown<R: TauriRuntime>(app: &AppHandle<R>) {
    if let Some(r) = app.try_state::<Runtime>() {
        r.stop.store(true, Ordering::Relaxed);
    }
    headphone_motion::shutdown();
}
#[tauri::command]
pub async fn ergonomics_get_state<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, Runtime>,
) -> Result<Snapshot, String> {
    authorize(&window)?;
    current(&state)
}
#[tauri::command]
pub async fn ergonomics_update_settings<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    app: AppHandle<R>,
    state: tauri::State<'_, Runtime>,
    settings: Settings,
) -> Result<Snapshot, String> {
    authorize_main(&window)?;
    let _delivery = state
        .delivery
        .lock()
        .map_err(|_| "Reminder scheduler unavailable")?;
    settings.validate()?;
    if settings.posture.enabled && !state.motion_enabled.load(Ordering::Relaxed) {
        return Err("Use Enable & calibrate to explicitly start AirPods sensing".into());
    }
    let stop_motion = !settings.posture.enabled && state.motion_enabled.load(Ordering::Relaxed);
    {
        let mut c = state
            .core
            .lock()
            .map_err(|_| "Reminder scheduler unavailable")?;
        save(
            state.path.as_deref().ok_or(
                "Cannot locate OfficeKit app-data directory; check permissions and restart",
            )?,
            &settings,
        )?;
        c.set_settings(settings, now());
        if !c.settings.meetings.enabled {
            state
                .calendar
                .lock()
                .map_err(|_| "Calendar reminders unavailable")?
                .clear();
        }
        c.error = None;
    }
    if stop_motion {
        state.motion_enabled.store(false, Ordering::Relaxed);
        headphone_motion::action("disable")?;
    }
    let s = current(&state)?;
    view(&app, &s)?;
    publish(&app, &s);
    Ok(s)
}

pub fn quick_controls_enabled(state: &Runtime) -> Result<bool, String> {
    state
        .core
        .lock()
        .map(|core| quick_controls_on(&core.settings))
        .map_err(|_| "Reminder scheduler unavailable".into())
}

/// On while something would remind: not paused, with at least one reminder switched on.
fn quick_controls_on(settings: &Settings) -> bool {
    !settings.quick_controls_paused
        && (settings.reminders().iter().any(|r| r.enabled)
            || settings.posture.enabled
            || settings.meetings.enabled)
}

/// The settings after the Quick controls switch, or None when it already is that way. Switching on with every reminder
/// off starts the eye breaks, so the switch always does what it says.
fn quick_controls_switched(settings: &Settings, enabled: bool) -> Option<Settings> {
    if quick_controls_on(settings) == enabled {
        return None;
    }
    let mut next = settings.clone();
    next.quick_controls_paused = !enabled;
    if enabled && !quick_controls_on(&next) {
        next.eyes.enabled = true;
    }
    Some(next)
}

#[tauri::command]
pub async fn ergonomics_quick_controls_status<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, Runtime>,
) -> Result<Snapshot, String> {
    authorize_quick_controls(&window)?;
    current(&state)
}

#[tauri::command]
pub async fn ergonomics_quick_controls_set_enabled<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    app: AppHandle<R>,
    state: tauri::State<'_, Runtime>,
    enabled: bool,
) -> Result<Snapshot, String> {
    authorize_quick_controls(&window)?;
    let _delivery = state
        .delivery
        .lock()
        .map_err(|_| "Reminder scheduler unavailable")?;
    let switched = {
        let core = state
            .core
            .lock()
            .map_err(|_| "Reminder scheduler unavailable")?;
        quick_controls_switched(&core.settings, enabled)
    };
    let Some(settings) = switched else {
        return current(&state);
    };
    settings.validate()?;
    save(
        state
            .path
            .as_deref()
            .ok_or("Cannot locate OfficeKit app-data directory; check permissions and restart")?,
        &settings,
    )?;
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| "Reminder scheduler unavailable")?;
        core.set_settings(settings, now());
    }
    if !enabled && state.motion_enabled.load(Ordering::Relaxed) {
        headphone_motion::action("disable")?;
        state.motion_enabled.store(false, Ordering::Relaxed);
    }
    let snapshot = current(&state)?;
    view(&app, &snapshot)?;
    publish(&app, &snapshot);
    Ok(snapshot)
}
#[tauri::command]
pub async fn ergonomics_reminder_action<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    app: AppHandle<R>,
    state: tauri::State<'_, Runtime>,
    reminder_id: String,
    action: String,
) -> Result<Snapshot, String> {
    authorize(&window)?;
    note_companion_press();
    let _delivery = state
        .delivery
        .lock()
        .map_err(|_| "Reminder scheduler unavailable")?;
    let return_afterwards = returns_to_previous_app(&action);
    // Record and Open Calendar do their one job here, then the reminder is finished like Done.
    let action = match action.as_str() {
        "coach" => {
            let selected = current(&state)?;
            if !coach_is_offered(selected.prompt.as_ref(), &reminder_id) {
                return Err("This reminder has changed; use the current one".into());
            }
            start_coach(&app)?;
            // Like Record, the reminder is finished once Coach me has done its one job.
            "done".to_string()
        }
        "record" | "open-calendar" | "join" => {
            let selected = current(&state)?;
            let allowed = selected.prompt.as_ref().is_some_and(|p| {
                p.id == reminder_id
                    && !p.preview
                    && if action == "record" {
                        p.record_offer
                    } else {
                        p.kind == "meeting"
                    }
            });
            if !allowed {
                return Err("This reminder has changed; use the current one".into());
            }
            if action == "record" {
                start_recording(&app)?;
            } else if action == "join" {
                // Join opens the meeting's link only when it is on an approved meeting host; otherwise Calendar.
                let link = {
                    let core = state
                        .core
                        .lock()
                        .map_err(|_| "Reminder scheduler unavailable")?;
                    let calendar = state
                        .calendar
                        .lock()
                        .map_err(|_| "Calendar reminders unavailable")?;
                    calendar
                        .snapshot(&core.settings.meetings, wall_now())
                        .selected_event
                        .and_then(|event| event.video_url)
                        .filter(|url| meeting_calendar::meeting_link_allowed(url))
                };
                match link {
                    Some(url) => open_meeting_link(&url)?,
                    None => open_calendar()?,
                }
            } else {
                open_calendar()?;
            }
            "done".to_string()
        }
        _ => action,
    };
    apply_reminder_action(&state, &reminder_id, &action)?;
    let s = current(&state)?;
    view(&app, &s)?;
    publish(&app, &s);
    if return_afterwards {
        return_to_previous_app(&app);
    }
    Ok(s)
}
/// Coach me is only for the current call, or for a started meeting that is offering a recording;
/// never for an older reminder or a preview.
fn coach_is_offered(prompt: Option<&Prompt>, reminder_id: &str) -> bool {
    prompt
        .is_some_and(|p| p.id == reminder_id && !p.preview && (p.kind == "call" || p.record_offer))
}
/// Opens a meeting's video link in the default browser or app. The link is checked again here, not only before.
pub(crate) fn open_meeting_link(url: &str) -> Result<(), String> {
    if !meeting_calendar::meeting_link_allowed(url) {
        return Err("This meeting has no link OfficeKit can open".into());
    }
    #[cfg(all(target_os = "macos", not(test)))]
    {
        return std::process::Command::new("/usr/bin/open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|_| "The meeting link could not be opened".into());
    }
    #[cfg(not(all(target_os = "macos", not(test))))]
    {
        let _ = url;
        Ok(())
    }
}

/// Opens the Calendar app. OfficeKit's own window is not involved.
pub(crate) fn open_calendar() -> Result<(), String> {
    #[cfg(all(target_os = "macos", not(test)))]
    {
        return std::process::Command::new("/usr/bin/open")
            .args(["-b", "com.apple.iCal"])
            .spawn()
            .map(|_| ())
            .map_err(|_| "Cannot open the Calendar app".into());
    }
    #[allow(unreachable_code)]
    Ok(())
}
fn start_recording<R: TauriRuntime>(app: &AppHandle<R>) -> Result<(), String> {
    // The recorder is built for the real window runtime; a test runtime has none.
    (app as &dyn std::any::Any)
        .downcast_ref::<AppHandle>()
        .ok_or_else(|| "Recording is not available here".to_string())
        .and_then(crate::start_meeting_recording_from_reminder)
}
fn coach_call_tick<R: TauriRuntime>(app: &AppHandle<R>) {
    if let Some(app) = (app as &dyn std::any::Any).downcast_ref::<AppHandle>() {
        crate::coach_me_call_tick(app);
    }
}
fn meeting_call_tick<R: TauriRuntime>(app: &AppHandle<R>) {
    if let Some(app) = (app as &dyn std::any::Any).downcast_ref::<AppHandle>() {
        crate::meeting_call_tick(app);
    }
}
fn start_coach<R: TauriRuntime>(app: &AppHandle<R>) -> Result<(), String> {
    (app as &dyn std::any::Any)
        .downcast_ref::<AppHandle>()
        .ok_or_else(|| "Coaching is not available here".to_string())
        .and_then(crate::start_coach_from_reminder)
}
fn recording_active<R: TauriRuntime>(app: &AppHandle<R>) -> bool {
    (app as &dyn std::any::Any)
        .downcast_ref::<AppHandle>()
        .is_some_and(crate::meeting_recording_active)
}
fn apply_reminder_action(state: &Runtime, reminder_id: &str, action: &str) -> Result<(), String> {
    let selected = current(state)?;
    if selected.prompt.as_ref().is_some_and(|p| p.kind == "call") {
        if !["done", "dismiss"].contains(&action) {
            return Err("Unsupported call reminder action".into());
        }
        state
            .calendar
            .lock()
            .map_err(|_| "Calendar reminders unavailable")?
            .decline_call();
        return Ok(());
    }
    if selected
        .prompt
        .as_ref()
        .is_some_and(|p| p.kind == "meeting")
        && !["pause", "resume"].contains(&action)
    {
        let mut calendar = state
            .calendar
            .lock()
            .map_err(|_| "Calendar reminders unavailable")?;
        if action == "close-preview"
            && reminder_id.is_empty()
            && selected.calendar.as_ref().is_some_and(|c| c.preview)
        {
            calendar.close_preview();
        } else if action == "done" {
            calendar.hide(reminder_id, &selected.settings.meetings, wall_now())?;
            // The call for this meeting has been answered; do not offer it again as a separate call.
            calendar.decline_call();
        } else {
            return Err("Unsupported meeting reminder action".into());
        }
    } else {
        state
            .core
            .lock()
            .map_err(|_| "Reminder scheduler unavailable")?
            .action(reminder_id, action, now())?;
    }
    Ok(())
}
#[tauri::command]
pub async fn ergonomics_preview<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    app: AppHandle<R>,
    state: tauri::State<'_, Runtime>,
    kind: String,
) -> Result<Snapshot, String> {
    authorize_main(&window)?;
    let _delivery = state
        .delivery
        .lock()
        .map_err(|_| "Reminder scheduler unavailable")?;
    if !["break", "eyes", "water", "posture", "meeting"].contains(&kind.as_str()) {
        return Err("Unknown preview kind".into());
    }
    if kind == "meeting" {
        state
            .calendar
            .lock()
            .map_err(|_| "Calendar reminders unavailable")?
            .preview(wall_now());
    } else {
        let mut c = state
            .core
            .lock()
            .map_err(|_| "Reminder scheduler unavailable")?;
        if c.prompt.is_some() {
            return Err("Dismiss the current reminder before previewing".into());
        }
        c.open(&kind, now(), true);
    }
    let s = current(&state)?;
    view(&app, &s)?;
    publish(&app, &s);
    Ok(s)
}
#[tauri::command]
pub async fn ergonomics_calendar_action<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    app: AppHandle<R>,
    state: tauri::State<'_, Runtime>,
    action: String,
) -> Result<Snapshot, String> {
    authorize_main(&window)?;
    match action.as_str() {
        "permission" => {
            if !cfg!(target_os = "macos") {
                return Err("Local calendar reminders are available on macOS".into());
            }
            meeting_calendar::request_permission();
        }
        "open" => {
            #[cfg(target_os = "macos")]
            std::process::Command::new("/usr/bin/open")
                .args(["-a", "Calendar"])
                .spawn()
                .map_err(|_| "Cannot open Calendar")?;
            #[cfg(not(target_os = "macos"))]
            return Err("Calendar is available on macOS".into());
        }
        "privacy" => {
            #[cfg(target_os = "macos")]
            std::process::Command::new("/usr/bin/open")
                .arg(CALENDAR_PRIVACY)
                .spawn()
                .map_err(|_| "Cannot open calendar privacy settings")?;
            #[cfg(not(target_os = "macos"))]
            return Err("Calendar privacy settings are available on macOS".into());
        }
        _ => return Err("Unsupported calendar action".into()),
    }
    let s = current(&state)?;
    publish(&app, &s);
    Ok(s)
}
#[tauri::command]
pub async fn ergonomics_motion_action<R: TauriRuntime>(
    window: tauri::WebviewWindow<R>,
    app: AppHandle<R>,
    state: tauri::State<'_, Runtime>,
    action: String,
) -> Result<Snapshot, String> {
    authorize_main(&window)?;
    let _delivery = state
        .delivery
        .lock()
        .map_err(|_| "Reminder scheduler unavailable")?;
    if !["enable", "disable", "calibrate"].contains(&action.as_str()) {
        return Err("Unsupported AirPods action".into());
    }
    if action == "calibrate" && !state.motion_enabled.load(Ordering::Relaxed) {
        return Err("Enable AirPods sensing before recalibrating".into());
    }
    headphone_motion::action(&action)?;
    if action == "enable" || action == "disable" {
        let enabled = action == "enable";
        let result = (|| {
            let mut c = state
                .core
                .lock()
                .map_err(|_| "Reminder scheduler unavailable".to_string())?;
            let mut settings = c.settings.clone();
            settings.posture.enabled = enabled;
            save(
                state.path.as_deref().ok_or(
                    "Cannot locate OfficeKit app-data directory; check permissions and restart",
                )?,
                &settings,
            )?;
            c.set_settings(settings, now());
            c.error = None;
            Ok::<(), String>(())
        })();
        if let Err(error) = result {
            let _ = headphone_motion::action("disable");
            state.motion_enabled.store(false, Ordering::Relaxed);
            if let Ok(mut c) = state.core.lock() {
                c.settings.posture.enabled = false;
                c.dwell_since = None;
                if c.prompt
                    .as_ref()
                    .is_some_and(|p| p.kind == "posture" && !p.preview)
                {
                    c.prompt = None;
                }
                c.error = Some(error.clone());
            }
            return Err(error);
        }
        state.motion_enabled.store(enabled, Ordering::Relaxed);
    }
    let s = current(&state)?;
    publish(&app, &s);
    Ok(s)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn meeting_cache(wall: u64) -> CalendarCore {
        let mut cache = CalendarCore::default();
        cache.replace(
            meeting_calendar::Feed {
                status: "allowed".into(),
                calendars: vec![],
                events: vec![meeting_calendar::Event {
                    id: "occurrence".into(),
                    calendar_id: "work".into(),
                    title: "PRIVATE MEETING".into(),
                    calendar_title: "Work".into(),
                    start: wall + 100,
                    end: None,
                    video_url: None,
                }],
            },
            wall,
        );
        cache
    }
    fn meeting_in(wall: u64, seconds: u64) -> CalendarCore {
        let mut cache = CalendarCore::default();
        cache.replace(
            meeting_calendar::Feed {
                status: "allowed".into(),
                calendars: vec![],
                events: vec![meeting_calendar::Event {
                    id: "later".into(),
                    calendar_id: "work".into(),
                    title: "Later".into(),
                    calendar_title: "Work".into(),
                    start: wall + seconds,
                    end: None,
                    video_url: None,
                }],
            },
            wall,
        );
        cache
    }
    fn fading_core() -> Core {
        let mut settings = Settings::default();
        settings.quiet_hours.enabled = false;
        settings.meetings.enabled = true;
        settings.water.enabled = true;
        settings.water.interval_minutes = 5;
        Core::new(settings, 0)
    }
    #[test]
    fn the_reminder_window_class_is_never_switched_at_runtime() {
        // object_setClass on tao's NSWindow made AppKit throw an NSException that aborted the
        // app (2026-12-04). The show path must only order the window front.
        let source = include_str!("ergonomics.rs");
        let call = ["object_", "setClass("].concat();
        let panel_type = ["NSPanel", "::class()"].concat();
        assert!(
            !source.contains(&call),
            "the reminder must not swap its window class"
        );
        assert!(
            !source.contains(&panel_type),
            "the reminder must stay tao's NSWindow"
        );
        assert!(source.contains("orderFrontRegardless"));
        // A click on the reminder must not activate OfficeKit: the window carries the non-activating style bit.
        assert!(
            source.contains("NSWindowStyleMask::NonactivatingPanel"),
            "the reminder window must be a non-activating panel style"
        );
    }
    #[test]
    fn appkit_work_on_the_reminder_path_reports_an_exception_instead_of_aborting() {
        assert_eq!(guard_appkit(|| 7), Ok(7));
        #[cfg(target_os = "macos")]
        {
            use objc2_foundation::{NSException, NSString};
            let result = guard_appkit(|| {
                let name = NSString::from_str("NSInternalInconsistencyException");
                let reason = NSString::from_str("test exception");
                NSException::new(&name, Some(&reason), None)
                    .expect("exception")
                    .raise();
            });
            assert!(result.is_err(), "a raised NSException becomes an error");
        }
    }
    #[test]
    fn only_record_and_coach_keep_the_user_in_officekit_after_a_reminder() {
        for action in [
            "done",
            "snooze",
            "skip",
            "dismiss",
            "open-calendar",
            "join",
            "pause",
        ] {
            assert!(
                returns_to_previous_app(action),
                "{action} returns to the user's app"
            );
        }
        assert!(!returns_to_previous_app("record"));
        assert!(!returns_to_previous_app("coach"));
    }
    #[test]
    fn closing_a_fading_in_reminder_moves_it_to_its_normal_interval() {
        let mut core = fading_core();
        let motion = headphone_motion::snapshot;
        assert_eq!(
            core.snapshot(190, motion()).prompt.unwrap().id,
            "teaser-water"
        );
        // Only the reminder on screen can be closed, and only with dismiss.
        assert!(core.action("teaser-eyes", "dismiss", 190).is_err());
        assert!(core.action("teaser-water", "done", 190).is_err());
        core.action("teaser-water", "dismiss", 190).unwrap();
        assert!(core.snapshot(191, motion()).prompt.is_none());
        let due = core.snapshot(191, motion()).next_due;
        let water = due.iter().find(|d| d.kind == "water").unwrap();
        assert_eq!(water.seconds, Some(5 * 60 - 1));
    }
    #[test]
    fn a_wellness_reminder_teases_only_in_its_last_two_minutes() {
        let mut core = fading_core();
        let motion = headphone_motion::snapshot;
        let at = |core: &Core, now: u64| core.snapshot(now, motion()).prompt;
        // Due at 300 s: nothing before 186 s, a faint teaser from 186 s, none once it is due.
        assert!(at(&core, 100).is_none());
        assert!(at(&core, 185).is_none());
        let teaser = at(&core, 190).unwrap();
        assert_eq!(
            (teaser.kind.as_str(), teaser.phase.as_str()),
            ("water", "teaser")
        );
        assert_eq!(teaser.remaining_seconds, Some(110));
        assert_eq!(teaser.id, "teaser-water");
        assert_eq!(at(&core, 299).unwrap().remaining_seconds, Some(1));
        assert!(
            at(&core, 300).is_none(),
            "due now: the real prompt takes over"
        );
        // Never while paused, quiet, away from the keyboard or with a prompt already open.
        core.active_input = false;
        assert!(at(&core, 250).is_none());
        core.active_input = true;
        core.paused_until = Some(9999);
        assert!(at(&core, 250).is_none());
        core.paused_until = None;
        core.quiet = true;
        assert!(at(&core, 250).is_none());
        core.quiet = false;
        core.open("eyes", 250, false);
        assert_eq!(at(&core, 250).unwrap().kind, "eyes");
        assert_eq!(at(&core, 250).unwrap().phase, "ready");
    }
    #[test]
    fn a_meeting_fades_in_from_thirty_minutes_and_yields_to_wellness_until_five() {
        let mut core = fading_core();
        let motion = headphone_motion::snapshot;
        let meeting_at = |core: &Core, left: u64| {
            with_calendar(
                core.snapshot(0, motion()),
                &meeting_in(1000, left),
                1000,
                600,
            )
            .prompt
        };
        assert!(meeting_at(&core, 1790).is_none(), "too faint to show");
        let faint = meeting_at(&core, 1700).unwrap();
        assert_eq!(
            (faint.kind.as_str(), faint.phase.as_str()),
            ("meeting", "ready")
        );
        assert_eq!(faint.remaining_seconds, Some(1700));
        // A wellness reminder on screen is not pushed aside before the last five minutes.
        core.open("water", 0, false);
        assert_eq!(meeting_at(&core, 1000).unwrap().kind, "water");
        assert_eq!(meeting_at(&core, 301).unwrap().kind, "water");
        assert_eq!(meeting_at(&core, 300).unwrap().kind, "meeting");
        assert_eq!(meeting_at(&core, 100).unwrap().kind, "meeting");
        // A wellness teaser always yields to a visible meeting.
        let core = fading_core();
        assert_eq!(core.snapshot(190, motion()).prompt.unwrap().phase, "teaser");
        let composed = with_calendar(
            core.snapshot(190, motion()),
            &meeting_in(1000, 900),
            1000,
            600,
        );
        assert_eq!(composed.prompt.unwrap().kind, "meeting");
    }
    fn offering_core(offer: bool) -> Core {
        let mut settings = Settings::default();
        settings.quiet_hours.enabled = false;
        settings.meetings.enabled = true;
        settings.meetings.offer_recording = offer;
        Core::new(settings, 0)
    }
    fn compose(core: &Core, cache: &CalendarCore, wall: u64) -> Snapshot {
        with_calendar(
            core.snapshot(0, headphone_motion::snapshot()),
            cache,
            wall,
            600,
        )
    }
    #[test]
    fn a_started_meeting_offers_record_only_when_the_setting_is_on() {
        let cache = meeting_in(1000, 0);
        let off = compose(&offering_core(false), &cache, 1000).prompt.unwrap();
        assert!(!off.record_offer);
        let on = compose(&offering_core(true), &cache, 1000).prompt.unwrap();
        assert_eq!(
            (on.kind.as_str(), on.phase.as_str()),
            ("meeting", "starting")
        );
        assert!(on.record_offer);
        let early = meeting_in(1000, 120);
        assert!(
            !compose(&offering_core(true), &early, 1000)
                .prompt
                .unwrap()
                .record_offer
        );
    }
    #[test]
    fn an_ad_hoc_call_is_offered_without_an_invite_and_never_over_a_meeting() {
        let mut cache = CalendarCore::default();
        cache.observe_call(Some(Some("Zoom")), false, 100);
        let prompt = compose(&offering_core(true), &cache, 110).prompt.unwrap();
        assert_eq!(prompt.kind, "call");
        assert_eq!(prompt.call_app.as_deref(), Some("Zoom"));
        assert!(prompt.record_offer);
        assert!(compose(&offering_core(false), &cache, 110).prompt.is_none());
        cache.observe_call(Some(Some("Zoom")), true, 111);
        assert!(
            compose(&offering_core(true), &cache, 112).prompt.is_none(),
            "already recording"
        );
        let mut with_meeting = meeting_in(110, 0);
        with_meeting.observe_call(Some(Some("Zoom")), false, 100);
        assert_eq!(
            compose(&offering_core(true), &with_meeting, 110)
                .prompt
                .unwrap()
                .kind,
            "meeting"
        );
    }
    #[test]
    fn call_reminders_only_accept_done_or_dismiss_and_decline_the_call() {
        let mut settings = Settings::default();
        settings.quiet_hours.enabled = false;
        settings.meetings.offer_recording = true;
        // The default quiet hours (22:00 to 08:00) hide the call reminder, so the clock must not matter.
        settings.quiet_hours.enabled = false;
        let state = Runtime {
            core: Arc::new(Mutex::new(Core::new(settings, 0))),
            delivery: Arc::new(Mutex::new(())),
            path: None,
            stop: Arc::new(AtomicBool::new(false)),
            motion_enabled: AtomicBool::new(false),
            companion_hit_areas: Mutex::new(None),
            calendar: Arc::new(Mutex::new({
                let mut cache = CalendarCore::default();
                cache.observe_call(Some(Some("Slack")), false, wall_now().saturating_sub(60));
                cache
            })),
        };
        assert!(current(&state)
            .unwrap()
            .prompt
            .is_some_and(|p| p.kind == "call"));
        assert!(apply_reminder_action(&state, "call-1", "snooze").is_err());
        apply_reminder_action(&state, "call-1", "dismiss").unwrap();
        assert!(current(&state)
            .unwrap()
            .prompt
            .is_none_or(|p| p.kind != "call"));
    }
    #[test]
    fn meeting_priority_pause_quiet_preview_and_wellness_restoration() {
        let mut settings = Settings::default();
        settings.quiet_hours.enabled = false;
        settings.meetings.enabled = true;
        let mut core = Core::new(settings, 0);
        core.open("water", 0, false);
        core.active_input = false;
        let cache = meeting_cache(1000);
        let snapshot = with_calendar(
            core.snapshot(0, headphone_motion::snapshot()),
            &cache,
            1000,
            600,
        );
        assert_eq!(
            snapshot.prompt.unwrap().kind,
            "meeting",
            "calendar bypasses activity gate"
        );
        assert_eq!(
            core.prompt.as_ref().unwrap().kind,
            "water",
            "composition must not replace wellness state"
        );
        core.active_input = true;
        core.paused_until = Some(3600);
        assert_eq!(
            with_calendar(
                core.snapshot(0, headphone_motion::snapshot()),
                &cache,
                1000,
                600
            )
            .prompt
            .unwrap()
            .kind,
            "water"
        );
        core.paused_until = None;
        core.settings.quiet_hours.enabled = true;
        assert_eq!(
            with_calendar(
                core.snapshot(0, headphone_motion::snapshot()),
                &cache,
                1000,
                1380
            )
            .prompt
            .unwrap()
            .kind,
            "water"
        );
        let mut preview = CalendarCore::default();
        preview.preview(1000);
        assert_eq!(
            with_calendar(
                core.snapshot(0, headphone_motion::snapshot()),
                &preview,
                1000,
                1380
            )
            .prompt
            .unwrap()
            .kind,
            "meeting"
        );
        assert_eq!(
            with_calendar(
                core.snapshot(0, headphone_motion::snapshot()),
                &cache,
                1046,
                600
            )
            .prompt
            .unwrap()
            .kind,
            "water",
            "stale feed restores wellness"
        );
    }
    #[test]
    fn meeting_action_ids_preview_and_global_pause_are_isolated() {
        let wall = wall_now();
        let mut settings = Settings::default();
        settings.quiet_hours.enabled = false;
        settings.meetings.enabled = true;
        let runtime = Runtime {
            core: Arc::new(Mutex::new(Core::new(settings, now()))),
            delivery: Arc::new(Mutex::new(())),
            path: None,
            stop: Arc::new(AtomicBool::new(false)),
            motion_enabled: AtomicBool::new(false),
            companion_hit_areas: Mutex::new(None),
            calendar: Arc::new(Mutex::new(meeting_cache(wall))),
        };
        assert!(apply_reminder_action(&runtime, "wrong", "done").is_err());
        assert!(apply_reminder_action(&runtime, "occurrence", "snooze").is_err());
        apply_reminder_action(&runtime, "occurrence", "done").unwrap();
        assert!(current(&runtime).unwrap().prompt.is_none());
        runtime.calendar.lock().unwrap().preview(wall);
        apply_reminder_action(&runtime, "", "close-preview").unwrap();
        assert!(!current(&runtime).unwrap().calendar.unwrap().preview);
        apply_reminder_action(&runtime, "", "pause").unwrap();
        assert!(current(&runtime)
            .unwrap()
            .paused_remaining_seconds
            .is_some());
        apply_reminder_action(&runtime, "", "resume").unwrap();
        assert!(current(&runtime)
            .unwrap()
            .paused_remaining_seconds
            .is_none());
    }
    #[test]
    fn meeting_preferences_migrate_roundtrip_and_reject_oversized_writes_atomically() {
        let path =
            std::env::temp_dir().join(format!("officekit-meeting-{}.json", uuid::Uuid::new_v4()));
        let mut settings = Settings::default();
        settings.meetings.enabled = true;
        settings.meetings.calendar_ids = vec!["work".into()];
        save(&path, &settings).unwrap();
        assert_eq!(load(&path).0, settings);
        let bytes = fs::read(&path).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("PRIVATE MEETING"));
        let mut old = serde_json::to_value(&settings).unwrap();
        old.as_object_mut().unwrap().remove("meetings");
        assert_eq!(
            serde_json::from_value::<Settings>(old).unwrap().meetings,
            MeetingSettings::default()
        );
        settings.meetings.calendar_ids =
            (0..9).map(|i| format!("{i}{}", "x".repeat(2047))).collect();
        assert!(settings.validate().is_ok());
        assert!(save(&path, &settings).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        fs::remove_file(path).unwrap();
    }
    fn enabled() -> Settings {
        let mut s = Settings::default();
        s.quiet_hours.enabled = false;
        s.breaks.enabled = true;
        s.eyes.enabled = true;
        s.water.enabled = true;
        s
    }
    #[test]
    fn defaults_are_opt_in() {
        let s = Settings::default();
        assert!(!s.breaks.enabled && !s.eyes.enabled && !s.water.enabled && !s.posture.enabled);
        assert!(s.validate().is_ok());
    }

    #[test]
    fn quick_controls_switch_acts_in_both_directions_and_skips_a_repeat() {
        let mut water = Settings::default();
        water.water.enabled = true;
        assert!(quick_controls_on(&water) && quick_controls_switched(&water, true).is_none());
        let paused = quick_controls_switched(&water, false).expect("switching off must act");
        assert!(
            paused.quick_controls_paused && paused.water.enabled && !quick_controls_on(&paused)
        );
        assert!(quick_controls_switched(&paused, false).is_none());
        assert_eq!(quick_controls_switched(&paused, true), Some(water));
        // A new install has no reminder on: the switch is off, and switching it on starts one.
        let fresh = Settings::default();
        assert!(!quick_controls_on(&fresh) && quick_controls_switched(&fresh, false).is_none());
        let started = quick_controls_switched(&fresh, true).expect("switching on must act");
        assert!(started.eyes.enabled && quick_controls_on(&started));
    }

    #[test]
    fn quick_controls_pause_is_persistent_and_rearms_saved_reminders_on_resume() {
        let mut core = Core::new(enabled(), 0);
        assert_eq!(core.due[0], Some(3000));
        let mut paused = core.settings.clone();
        paused.quick_controls_paused = true;
        core.set_settings(paused, 100);
        assert!(core.due.iter().all(Option::is_none));
        core.tick(100_000, 600, None);
        assert!(core.prompt.is_none());

        let mut resumed = core.settings.clone();
        resumed.quick_controls_paused = false;
        core.set_settings(resumed, 100_000);
        assert_eq!(core.due[0], Some(103_000));
        assert!(core.settings.breaks.enabled);
    }

    #[test]
    fn recent_keyboard_pointer_or_voice_input_enables_delivery_but_silent_mic_does_not() {
        assert!(!activity_active(f64::INFINITY, f64::INFINITY));
        assert!(activity_active(0.0, f64::INFINITY));
        assert!(activity_active(119.0, f64::INFINITY), "input 119 s ago");
        assert!(activity_active(120.0, f64::INFINITY), "input 120 s ago");
        assert!(!activity_active(121.0, f64::INFINITY), "away after 2 min");
        assert!(!activity_active(120.01, f64::INFINITY));
        assert!(activity_active(f64::INFINITY, 10.0));
        assert!(activity_active(f64::INFINITY, 119.0), "dictation 119 s ago");
        assert!(
            !activity_active(f64::INFINITY, 121.0),
            "dictation 121 s ago"
        );
        assert!(!activity_active(f64::INFINITY, f64::INFINITY));
        assert!(!activity_active(f64::NAN, -1.0));
    }

    #[test]
    fn only_hardware_input_counts_so_app_generated_events_keep_the_person_away() {
        // An AI tool or automation posting synthetic events leaves the hardware idle time large.
        assert!(!activity_active(10_000.0, f64::INFINITY));
        let swift = include_str!("../macos-user-activity.swift");
        let start = swift
            .find("officekit_user_hardware_idle_seconds")
            .expect("a hardware-only idle reader exists");
        let body = &swift[start..];
        let body = &body[..body.find('}').unwrap()];
        assert!(
            body.contains(".hidSystemState"),
            "hardware (HID) events only"
        );
        assert!(!body.contains(".combinedSessionState"));
        // Both exports share one reader, which must query the state its caller passes.
        let reader = swift
            .find("func idleSeconds(_ state: CGEventSourceStateID)")
            .expect("one shared idle reader");
        let reader = &swift[reader..];
        let reader = &reader[..reader.find('}').unwrap()];
        assert!(reader.contains("secondsSinceLastEventType(\n        state,"));
        let native = include_str!("ergonomics.rs");
        let reader = native
            .find("fn native_activity_active() -> bool {")
            .unwrap();
        assert!(native[reader..reader + 300].contains("officekit_user_hardware_idle_seconds()"));
    }

    fn run(c: &mut Core, from: u64, to: u64, active: bool) {
        for n in from..=to {
            c.tick_with_activity(n, 720, None, active);
        }
    }
    fn due_in(c: &Core, now: u64, kind: &str) -> Option<u64> {
        c.snapshot(now, headphone_motion::snapshot())
            .next_due
            .into_iter()
            .find(|d| d.kind == kind)
            .and_then(|d| d.seconds)
    }

    #[test]
    fn timers_hold_still_while_away_and_report_active_seconds_left() {
        let mut settings = enabled();
        settings.posture.enabled = true;
        let mut c = Core::new(settings, 0);
        run(&mut c, 1, 100, true);
        assert_eq!(due_in(&c, 100, "eyes"), Some(1100));
        // A short time away (under the natural-break threshold) holds every timer still.
        run(&mut c, 101, 170, false);
        let away = c.snapshot(170, headphone_motion::snapshot());
        assert!(away.away);
        assert_eq!(due_in(&c, 170, "eyes"), Some(1100));
        assert_eq!(due_in(&c, 170, "break"), Some(2900));
        assert_eq!(due_in(&c, 170, "water"), Some(3500));
        assert_eq!(
            due_in(&c, 170, "posture"),
            Some(200),
            "posture cooldown too"
        );
        run(&mut c, 171, 200, true);
        let back = c.snapshot(200, headphone_motion::snapshot());
        assert!(!back.away);
        assert!(!back.natural_break, "70 s away is not a break");
        assert_eq!(due_in(&c, 200, "eyes"), Some(1070));
        assert_eq!(due_in(&c, 200, "water"), Some(3470));
        // A long time away holds water still too.
        run(&mut c, 201, 5000, false);
        assert_eq!(due_in(&c, 5000, "water"), Some(3470));
        assert!(c.prompt.is_none(), "nothing opens while away");
    }

    #[test]
    fn a_reminder_is_due_after_its_active_minutes_spread_across_idle_gaps() {
        let mut settings = Settings::default();
        settings.quiet_hours.enabled = false;
        settings.eyes.enabled = true; // 20 active minutes
        let mut c = Core::new(settings, 0);
        run(&mut c, 1, 500, true);
        run(&mut c, 501, 600, false);
        run(&mut c, 601, 1000, true);
        run(&mut c, 1001, 1100, false);
        run(&mut c, 1101, 1399, true);
        assert!(c.prompt.is_none(), "1199 active seconds so far");
        assert_eq!(due_in(&c, 1399, "eyes"), Some(1));
        run(&mut c, 1400, 1400, true);
        assert_eq!(c.prompt.as_ref().map(|p| p.kind.as_str()), Some("eyes"));
    }

    #[test]
    fn coming_back_after_five_minutes_away_resets_eyes_and_breaks_but_not_water() {
        // Away starts AWAY_AFTER_SECONDS after the last input, so 180 s of "away" ticks is 300 s idle.
        let mut short = Core::new(enabled(), 0);
        run(&mut short, 1, 600, true);
        run(&mut short, 601, 779, false); // 299 s without input
        run(&mut short, 780, 780, true);
        assert_eq!(due_in(&short, 780, "eyes"), Some(599));
        assert!(
            !short
                .snapshot(780, headphone_motion::snapshot())
                .natural_break
        );

        let mut c = Core::new(enabled(), 0);
        run(&mut c, 1, 600, true);
        run(&mut c, 601, 780, false); // 300 s without input
        assert_eq!(due_in(&c, 780, "eyes"), Some(600), "held while still away");
        run(&mut c, 781, 781, true);
        assert_eq!(due_in(&c, 781, "eyes"), Some(1200), "eye rest from full");
        assert_eq!(
            due_in(&c, 781, "break"),
            Some(3000),
            "move & stretch from full"
        );
        assert_eq!(
            due_in(&c, 781, "water"),
            Some(2999),
            "water keeps its timer"
        );
        let back = c.snapshot(781, headphone_motion::snapshot());
        assert!(back.natural_break && !back.away);
        let json = serde_json::to_value(&back).unwrap();
        assert_eq!(json["naturalBreak"], true);
        assert_eq!(json["away"], false);
        run(&mut c, 782, 840, true);
        assert!(c.snapshot(840, headphone_motion::snapshot()).natural_break);
        run(&mut c, 841, 841, true);
        assert!(
            !c.snapshot(841, headphone_motion::snapshot()).natural_break,
            "the note clears after a minute"
        );
        assert_eq!(due_in(&c, 841, "eyes"), Some(1140));
    }

    #[test]
    fn a_snooze_counts_active_time_only() {
        let mut settings = Settings::default();
        settings.quiet_hours.enabled = false;
        settings.water.enabled = true;
        let mut c = Core::new(settings, 0);
        c.open("water", 0, false);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "snooze", 0).unwrap(); // 5 active minutes
        run(&mut c, 1, 100, true);
        run(&mut c, 101, 1100, false);
        assert_eq!(due_in(&c, 1100, "water"), Some(200));
        run(&mut c, 1101, 1299, true);
        assert!(c.prompt.is_none());
        run(&mut c, 1300, 1300, true);
        assert_eq!(c.prompt.as_ref().map(|p| p.kind.as_str()), Some("water"));
    }

    /// Like the main loop: observe the sleep clock, then tick, once a second.
    fn run_observed(c: &mut Core, clock_offset: u64, from: u64, to: u64, active: bool) {
        for n in from..=to {
            c.observe_wall(clock_offset + n, n);
            c.tick_with_activity(n, 720, None, active);
        }
    }

    #[test]
    fn sleep_is_time_away_and_a_long_sleep_is_a_natural_break() {
        let mut c = Core::new(enabled(), 0);
        c.observe_wall(10_000, 0);
        run(&mut c, 1, 600, true);
        c.observe_wall(10_600, 600);
        // Monotonic time stops during sleep; the sleep clock's jump is the time away.
        c.observe_wall(10_800, 600);
        run(&mut c, 601, 601, true);
        assert_eq!(
            due_in(&c, 601, "eyes"),
            Some(599),
            "a short sleep holds timers"
        );
        assert!(!c.snapshot(601, headphone_motion::snapshot()).natural_break);
        c.observe_wall(10_801, 601);
        c.observe_wall(11_601, 601);
        run(&mut c, 602, 602, true);
        assert_eq!(due_in(&c, 602, "eyes"), Some(1199));
        assert_eq!(due_in(&c, 602, "break"), Some(2999));
        assert_eq!(
            due_in(&c, 602, "water"),
            Some(2998),
            "water held, not reset"
        );
        assert!(c.snapshot(602, headphone_motion::snapshot()).natural_break);
    }

    /// CR-4: the loop stalled 200 s while the Mac stayed awake, so the sleep clock and the
    /// monotonic clock moved together. The stall is counted once (by the tick), not twice, so
    /// it is not a 400 s natural break.
    #[test]
    fn an_awake_loop_stall_counts_its_time_once() {
        let mut c = Core::new(enabled(), 0);
        c.observe_wall(10_000, 0);
        run_observed(&mut c, 10_000, 1, 600, true);
        assert_eq!(due_in(&c, 600, "eyes"), Some(600));
        let water = due_in(&c, 600, "water");
        run_observed(&mut c, 10_000, 800, 800, true);
        let s = c.snapshot(800, headphone_motion::snapshot());
        assert!(!s.natural_break, "a 200 s stall is not a natural break");
        assert_eq!(
            due_in(&c, 800, "eyes"),
            Some(600),
            "the stall held eye rest once; it did not reset it"
        );
        assert_eq!(due_in(&c, 800, "water"), water, "water held too");
        // A stall of 400 s is still time away the tick counts, once: a natural break.
        run_observed(&mut c, 10_000, 1_200, 1_200, true);
        assert!(
            c.snapshot(1_200, headphone_motion::snapshot())
                .natural_break
        );
        // Sleep during a stall: only the part the monotonic clock missed is added again.
        let mut slept = Core::new(enabled(), 0);
        run_observed(&mut slept, 10_000, 0, 600, true);
        slept.observe_wall(10_000 + 600 + 100 + 150, 700);
        slept.tick_with_activity(700, 720, None, true);
        assert!(
            !slept
                .snapshot(700, headphone_motion::snapshot())
                .natural_break,
            "100 s stalled + 150 s asleep = 250 s away, under the 300 s break"
        );
    }

    /// QA-10: the sleep clock is not the wall clock. On macOS it is CLOCK_MONOTONIC, which keeps
    /// counting through sleep and ignores clock changes, so a forward clock change (manual or
    /// automatic) is no jump at all: no time away, no natural break, timers keep their place.
    /// Only a jump the monotonic clock did not see is sleep.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_sleep_clock_ignores_wall_clock_changes() {
        let first = sleep_clock_now();
        assert!(
            first < wall_now() / 2,
            "seconds since boot ({first}), not since 1970: a clock change cannot move it"
        );
        assert!(sleep_clock_now() >= first, "it never runs backwards");
        assert!(first >= now(), "it includes everything Instant counts");
    }

    #[test]
    fn meeting_countdowns_run_on_clock_time_while_away() {
        let mut settings = enabled();
        settings.meetings.enabled = true;
        let mut c = Core::new(settings, 0);
        run(&mut c, 1, 1000, false);
        let wall = 50_000;
        let snapshot = with_calendar(
            c.snapshot(1000, headphone_motion::snapshot()),
            &meeting_in(wall, 120),
            wall,
            720,
        );
        let prompt = snapshot.prompt.unwrap();
        assert_eq!(prompt.kind, "meeting");
        assert_eq!(prompt.remaining_seconds, Some(120));
    }

    #[test]
    fn mocked_tauri_windows_cover_authorization_visibility_and_state_delivery() {
        let app = tauri::test::mock_app();
        let main = tauri::WebviewWindowBuilder::new(
            &app,
            "main",
            tauri::WebviewUrl::App("index.html".into()),
        )
        .build()
        .unwrap();
        assert!(authorize(&main).is_ok());
        assert!(authorize_main(&main).is_ok());

        let mut core = Core::new(Settings::default(), 0);
        let hidden = core.snapshot(0, headphone_motion::snapshot());
        assert!(view(app.handle(), &hidden).is_ok());
        core.open("water", 1, true);
        let visible = core.snapshot(1, headphone_motion::snapshot());
        assert!(view(app.handle(), &visible).is_ok());
        let companion = app.get_webview_window("ergonomics").unwrap();
        assert!(authorize(&companion).is_ok());
        assert!(authorize_main(&companion).is_err());
        assert!(show_without_activation(app.handle(), &companion).is_ok());
        publish(app.handle(), &visible);
        core.action("", "close-preview", 2).unwrap();
        let hidden = core.snapshot(2, headphone_motion::snapshot());
        assert!(view(app.handle(), &hidden).is_ok());
        // Closing destroys the mascot window like the speech coach panel; a repeat close finds nothing to do.
        assert!(view(app.handle(), &hidden).is_ok());
    }

    #[test]
    fn native_scheduler_starts_with_session_only_motion_and_shuts_down() {
        let root = std::env::temp_dir().join(format!(
            "officekit-ergonomics-runtime-{}",
            uuid::Uuid::new_v4()
        ));
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.officekit.test".into();
        context.config_mut().app.app_directories_override = Some(
            tauri::utils::config::AppDirectoriesOverride::Root(root.clone().into()),
        );
        let app = tauri::test::mock_builder().build(context).unwrap();
        let data = app.path().app_data_dir().unwrap();
        fs::create_dir_all(&data).unwrap();
        let path = data.join("ergonomics-v1.json");
        let mut stored = Settings::default();
        stored.posture.enabled = true;
        save(&path, &stored).unwrap();

        start(app.handle());
        let runtime = app.state::<Runtime>();
        let snapshot = current(&runtime).unwrap();
        assert!(!snapshot.settings.posture.enabled);
        assert_eq!(snapshot.error, None);
        assert!(!runtime.motion_enabled.load(Ordering::Relaxed));
        assert!(!load(&path).0.posture.enabled);

        std::thread::sleep(Duration::from_millis(1100));
        shutdown(app.handle());
        assert!(runtime.stop.load(Ordering::Relaxed));
        std::thread::sleep(Duration::from_millis(50));
        drop(runtime);
        drop(app);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn scheduler_profile_gate_and_missing_app_data_fail_safely() {
        let disabled_app = tauri::test::mock_app();
        start_with_profile_and_path(disabled_app.handle(), "unknown", None);
        assert!(disabled_app.try_state::<Runtime>().is_none());
        shutdown(disabled_app.handle());

        let missing_path_app = tauri::test::mock_app();
        start_with_profile_and_path(missing_path_app.handle(), "development", None);
        let runtime = missing_path_app.state::<Runtime>();
        let state = current(&runtime).unwrap();
        assert!(state.error.unwrap().contains("app-data directory"));
        assert!(runtime.path.is_none());
        std::thread::sleep(Duration::from_millis(1100));
        shutdown(missing_path_app.handle());
        std::thread::sleep(Duration::from_millis(50));
    }

    #[test]
    fn coach_me_is_only_offered_for_the_current_call_or_a_meeting_with_a_record_offer() {
        let prompt = |kind: &str, preview: bool, record_offer: bool| Prompt {
            id: "current".into(),
            kind: kind.into(),
            phase: "ready".into(),
            remaining_seconds: None,
            preview,
            record_offer,
            call_app: None,
            deadline: 0,
        };
        assert!(!coach_is_offered(None, "current"), "no reminder is showing");
        assert!(
            !coach_is_offered(Some(&prompt("call", false, false)), "older"),
            "an older reminder is refused"
        );
        assert!(
            !coach_is_offered(Some(&prompt("call", true, false)), "current"),
            "a preview is refused"
        );
        assert!(
            !coach_is_offered(Some(&prompt("meeting", false, false)), "current"),
            "a meeting that offers no recording is refused"
        );
        assert!(
            !coach_is_offered(Some(&prompt("water", false, false)), "current"),
            "a break is refused"
        );
        assert!(coach_is_offered(
            Some(&prompt("call", false, false)),
            "current"
        ));
        assert!(coach_is_offered(
            Some(&prompt("meeting", false, true)),
            "current"
        ));
    }

    #[test]
    fn mocked_ipc_commands_validate_persist_and_sequence_reminder_actions() {
        let root = std::env::temp_dir().join(format!(
            "officekit-ergonomics-commands-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&root).unwrap();
        let app = tauri::test::mock_app();
        let main = tauri::WebviewWindowBuilder::new(
            &app,
            "main",
            tauri::WebviewUrl::App("index.html".into()),
        )
        .build()
        .unwrap();
        app.manage(Runtime {
            core: Arc::new(Mutex::new(Core::new(Settings::default(), now()))),
            delivery: Arc::new(Mutex::new(())),
            path: Some(root.join("ergonomics-v1.json")),
            stop: Arc::new(AtomicBool::new(false)),
            motion_enabled: AtomicBool::new(false),
            companion_hit_areas: Mutex::new(None),
            calendar: Arc::new(Mutex::new(CalendarCore::default())),
        });

        let initial = tauri::async_runtime::block_on(ergonomics_get_state(
            main.clone(),
            app.state::<Runtime>(),
        ))
        .unwrap();
        assert!(!initial.settings.breaks.enabled);

        let mut invalid = Settings::default();
        invalid.water.interval_minutes = 4;
        assert!(tauri::async_runtime::block_on(ergonomics_update_settings(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            invalid,
        ))
        .is_err());

        let mut settings = Settings::default();
        settings.breaks.enabled = true;
        settings.breaks.interval_minutes = 65;
        let saved = tauri::async_runtime::block_on(ergonomics_update_settings(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            settings,
        ))
        .unwrap();
        assert_eq!(saved.settings.breaks.interval_minutes, 65);
        assert!(root.join("ergonomics-v1.json").is_file());

        assert!(tauri::async_runtime::block_on(ergonomics_preview(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            "unknown".into(),
        ))
        .is_err());
        let preview = tauri::async_runtime::block_on(ergonomics_preview(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            "water".into(),
        ))
        .unwrap();
        let preview_id = preview.prompt.unwrap().id;
        assert!(tauri::async_runtime::block_on(ergonomics_reminder_action(
            app.get_webview_window("ergonomics").unwrap(),
            app.handle().clone(),
            app.state::<Runtime>(),
            preview_id,
            "start".into(),
        ))
        .is_ok());
        assert!(tauri::async_runtime::block_on(ergonomics_reminder_action(
            app.get_webview_window("ergonomics").unwrap(),
            app.handle().clone(),
            app.state::<Runtime>(),
            String::new(),
            "close-preview".into(),
        ))
        .is_ok());

        // Coach me for a reminder that is not showing is refused, whatever its id.
        assert_eq!(
            tauri::async_runtime::block_on(ergonomics_reminder_action(
                main.clone(),
                app.handle().clone(),
                app.state::<Runtime>(),
                "stale-reminder".into(),
                "coach".into(),
            ))
            .err()
            .as_deref(),
            Some("This reminder has changed; use the current one")
        );
        assert!(tauri::async_runtime::block_on(ergonomics_reminder_action(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            String::new(),
            "pause".into(),
        ))
        .is_ok());
        assert!(tauri::async_runtime::block_on(ergonomics_reminder_action(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            String::new(),
            "resume".into(),
        ))
        .is_ok());

        assert!(tauri::async_runtime::block_on(ergonomics_motion_action(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            "calibrate".into(),
        ))
        .is_err());
        let enabled = tauri::async_runtime::block_on(ergonomics_motion_action(
            main.clone(),
            app.handle().clone(),
            app.state::<Runtime>(),
            "enable".into(),
        ))
        .unwrap();
        assert!(enabled.settings.posture.enabled);
        let mut updated = enabled.settings;
        updated.posture.enabled = false;
        let disabled = tauri::async_runtime::block_on(ergonomics_update_settings(
            main,
            app.handle().clone(),
            app.state::<Runtime>(),
            updated,
        ))
        .unwrap();
        assert!(!disabled.settings.posture.enabled);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn headphone_sensing_never_restores_automatically_after_restart() {
        let mut settings = Settings::default();
        settings.posture.enabled = true;
        assert!(!safe_restart_settings(settings).posture.enabled);
    }
    #[test]
    fn corners_use_monitor_work_area_and_physical_scale() {
        assert_eq!(
            corner_position("top-left", -1920, 40, 1920, 1080, 2.0),
            (-1888, 72)
        );
        // The card is 380 x 240 pt: 760 x 480 physical at scale 2, with a 32 px inset.
        assert_eq!(
            corner_position("top-right", -1920, 40, 1920, 1080, 2.0),
            (-792, 72)
        );
        assert_eq!(
            corner_position("bottom-left", -1920, 40, 1920, 1080, 2.0),
            (-1888, 608)
        );
        assert_eq!(
            corner_position("bottom-right", -1920, 40, 1920, 1080, 2.0),
            (-792, 608)
        );
        assert_eq!(corner_position("bottom-right", 0, 0, 100, 100, 1.0), (0, 0));
    }
    #[test]
    fn independent_deadlines_and_stale_ids() {
        let mut c = Core::new(enabled(), 0);
        c.tick(1200, 720, None);
        assert!(c.prompt.is_none());
        c.tick(1201, 720, None);
        assert!(c.prompt.is_none());
        c.tick(2401, 720, None);
        assert!(c.prompt.is_none());
        c.tick(3601, 720, None);
        assert!(c.prompt.is_none());
        c.rearm(3601);
        for n in 3602..=4801 {
            c.tick(n, 720, None);
        }
        assert_eq!(c.prompt.as_ref().unwrap().kind, "eyes");
        assert!(c.action("stale", "start", 4801).is_err());
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "start", 4801).unwrap();
        c.tick(4821, 720, None);
        assert_eq!(c.prompt.as_ref().unwrap().phase, "complete");
    }
    #[test]
    fn reminders_due_together_open_once_and_do_not_cascade() {
        let mut settings = Settings::default();
        settings.water.enabled = true;
        settings.eyes.enabled = true;
        settings.breaks.enabled = true;
        settings.eyes.interval_minutes = 60;
        settings.breaks.interval_minutes = 60;
        let mut c = Core::new(settings, 0);
        // Two minutes away (not long enough for a natural break) push all three back together.
        for now in [60, 120] {
            c.tick_with_activity(now, 720, None, false);
        }
        for now in (180..=3660).step_by(60) {
            c.tick_with_activity(now, 720, None, true);
            assert!(c.prompt.is_none(), "time away does not count ({now})");
        }
        c.tick_with_activity(3720, 720, None, true);
        assert!(c.prompt.is_some());
        assert!(c.due.iter().flatten().all(|deadline| *deadline > 3720));
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "dismiss", 3721).unwrap();
        c.tick_with_activity(3722, 720, None, true);
        assert!(
            c.prompt.is_none(),
            "old reminders must not cascade after dismissal"
        );
    }
    #[test]
    fn automatic_prompt_hides_when_activity_expires_but_preview_does_not() {
        let mut c = Core::new(Settings::default(), 0);
        c.open("water", 1, false);
        assert!(c.snapshot(1, headphone_motion::snapshot()).prompt.is_some());
        c.tick_with_activity(2, 720, None, false);
        assert!(c.prompt.is_some());
        assert!(c.snapshot(2, headphone_motion::snapshot()).prompt.is_none());
        c.tick_with_activity(3, 720, None, true);
        assert!(c.snapshot(3, headphone_motion::snapshot()).prompt.is_some());
        c.open("water", 4, true);
        c.tick_with_activity(5, 720, None, false);
        assert!(c.snapshot(5, headphone_motion::snapshot()).prompt.is_some());
    }
    #[test]
    fn automatic_prompt_and_exercise_timer_pause_while_inactive() {
        let mut c = Core::new(Settings::default(), 0);
        c.open("water", 1, false);
        c.tick_with_activity(700, 720, None, false);
        assert!(c
            .snapshot(700, headphone_motion::snapshot())
            .prompt
            .is_none());
        c.tick_with_activity(701, 720, None, true);
        assert_eq!(c.prompt.as_ref().map(|p| p.phase.as_str()), Some("ready"));

        c.open("break", 702, false);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "start", 702).unwrap();
        let remaining = c.prompt.as_ref().unwrap().remaining_seconds;
        c.tick_with_activity(1402, 720, None, false);
        assert!(c
            .snapshot(1402, headphone_motion::snapshot())
            .prompt
            .is_none());
        c.tick_with_activity(1403, 720, None, true);
        assert_eq!(c.prompt.as_ref().unwrap().phase, "active");
        assert_eq!(c.prompt.as_ref().unwrap().remaining_seconds, remaining);
    }
    #[test]
    fn bounds_and_unknown_fields() {
        let mut s = enabled();
        s.water.duration_seconds = 1;
        assert!(s.validate().is_err());
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value["unknown"] = true.into();
        assert!(serde_json::from_value::<Settings>(value).is_err());
    }
    #[test]
    fn quiet_wrap_and_pause() {
        let mut c = Core::new(enabled(), 0);
        c.settings.quiet_hours.enabled = true;
        assert!(c.settings.quiet_hours.contains(23 * 60));
        assert!(c.settings.quiet_hours.contains(7 * 60));
        assert!(!c.settings.quiet_hours.contains(12 * 60));
        c.action("", "pause", 0).unwrap();
        assert_eq!(c.paused_until, Some(3600));
        c.action("", "resume", 1).unwrap();
        assert_eq!(c.due[1], Some(1201));
    }

    #[test]
    fn non_wrapping_quiet_hours_and_settings_edits_clear_stale_state() {
        let mut hours = QuietHours {
            enabled: true,
            start_minutes: 600,
            end_minutes: 900,
        };
        assert!(hours.contains(600));
        assert!(hours.contains(899));
        assert!(!hours.contains(900));
        hours.enabled = false;
        assert!(!hours.contains(700));

        let mut c = Core::new(enabled(), 10);
        c.dwell_since = Some(11);
        c.open("posture", 12, false);
        let mut changed = c.settings.clone();
        changed.posture.dwell_seconds += 1;
        changed.quiet_hours.start_minutes += 1;
        c.set_settings(changed, 13);
        assert_eq!(c.dwell_since, None);
        assert_eq!(c.posture_after, 13);
        assert!(c.prompt.is_none());
    }

    #[test]
    fn the_companion_counts_as_visible_only_once_its_window_exists_and_is_shown() {
        let app = tauri::test::mock_app();
        assert!(!companion_visible(app.handle()), "no companion window yet");
        let mut core = Core::new(Settings::default(), 0);
        core.open("water", 1, true);
        let shown = core.snapshot(1, headphone_motion::snapshot());
        view(app.handle(), &shown).unwrap();
        // The mock window does not track hide(); the real show and hide are covered by the installed check.
        assert!(companion_visible(app.handle()));
    }

    #[test]
    fn posture_preview_can_close_and_posture_snooze_uses_its_own_delay() {
        let mut s = Settings::default();
        s.quiet_hours.enabled = false;
        s.posture.enabled = true;
        let mut c = Core::new(s, 0);
        c.open("posture", 1, true);
        assert!(c.action("", "close-preview", 2).is_ok());
        assert!(c.prompt.is_none());
        c.open("posture", 3, false);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "snooze", 4).unwrap();
        assert_eq!(c.posture_after, 304);
        assert_eq!(c.dwell_since, None);
        assert!(c.action("", "close-preview", 5).is_ok());
        assert!(c.action("missing", "unsupported", 5).is_err());
        c.open("posture", 6, true);
        let id = c.prompt.as_ref().unwrap().id.clone();
        assert!(c.action(&id, "unsupported", 6).is_err());
    }

    #[test]
    fn native_clock_helpers_return_bounded_monotonic_values() {
        let before = now();
        let wall = wall_now();
        let local_minute = minute();
        assert!(now() >= before);
        assert!(wall > 1_700_000_000);
        assert!(local_minute < 1440);
    }

    #[test]
    fn the_launcher_shows_the_reminder_that_comes_next() {
        use crate::launcher_widgets::Break;
        let mut c = Core::new(enabled(), 0);
        c.settings.eyes.enabled = true;
        c.rearm(0);
        assert!(matches!(c.next_break(60), Break::Due(kind, 1140, 1200) if kind == "eyes"));
        c.paused_until = Some(500);
        assert!(matches!(c.next_break(60), Break::Paused));
        c.paused_until = None;
        (
            c.settings.breaks.enabled,
            c.settings.eyes.enabled,
            c.settings.water.enabled,
        ) = (false, false, false);
        assert!(matches!(c.next_break(60), Break::Off));
    }
    #[test]
    fn snapshots_report_countdown_pause_and_quiet_deadlines() {
        let mut c = Core::new(enabled(), 0);
        c.settings.posture.enabled = true;
        let initial = c.snapshot(10, headphone_motion::snapshot());
        assert_eq!(initial.activity_supported, cfg!(target_os = "macos"));
        assert_eq!(initial.next_due[0].seconds, Some(2990));
        assert_eq!(initial.next_due[3].kind, "posture");
        assert_eq!(initial.next_due[3].seconds, Some(290));
        let serialized = serde_json::to_value(&initial).unwrap();
        assert_eq!(
            serialized["activitySupported"].as_bool(),
            Some(cfg!(target_os = "macos"))
        );
        assert_eq!(serialized["nextDue"][3]["kind"], "posture");
        assert_eq!(serialized["nextDue"][3]["seconds"], 290);
        c.open("break", 11, false);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "start", 11).unwrap();
        c.tick(60, 720, None);
        assert_eq!(c.prompt.as_ref().unwrap().remaining_seconds, Some(71));
        c.tick(120, 720, None);
        c.tick(131, 720, None);
        assert_eq!(c.prompt.as_ref().unwrap().phase, "complete");
        assert_eq!(c.prompt.as_ref().unwrap().remaining_seconds, None);
        c.action("", "pause", 132).unwrap();
        let paused = c.snapshot(150, headphone_motion::snapshot());
        assert_eq!(paused.paused_remaining_seconds, Some(3582));
        assert!(paused.next_due.iter().all(|due| due.seconds.is_none()));
        c.settings.quiet_hours.enabled = true;
        c.tick(151, 1320, None);
        let quiet = c.snapshot(152, headphone_motion::snapshot());
        assert!(quiet.next_due.iter().all(|due| due.seconds.is_none()));
    }
    #[test]
    fn ready_expires_and_rearms_only_its_kind() {
        let mut c = Core::new(enabled(), 0);
        c.open("eyes", 1, false);
        c.tick(60, 720, None);
        assert!(c.prompt.is_some());
        c.tick(61, 720, None);
        assert!(c.prompt.is_none());
        assert_eq!(c.due, [Some(3000), Some(1261), Some(3600)]);
    }
    #[test]
    fn snooze_and_preview_do_not_disturb_other_deadlines() {
        let mut c = Core::new(enabled(), 0);
        let due = c.due;
        c.open("water", 1, true);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "snooze", 2).unwrap();
        assert_eq!(c.due, due);
        c.open("water", 3, false);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "snooze", 4).unwrap();
        assert_eq!(c.due, [Some(3000), Some(1200), Some(304)]);
        assert!(c.action(&id, "done", 5).is_err());
    }
    #[test]
    fn settings_rearm_only_changed_reminder() {
        let mut c = Core::new(enabled(), 0);
        let mut s = c.settings.clone();
        s.water.interval_minutes = 90;
        c.set_settings(s, 100);
        assert_eq!(c.due, [Some(3000), Some(1200), Some(5500)]);
        let mut s = c.settings.clone();
        s.eyes.enabled = false;
        c.open("eyes", 100, false);
        c.set_settings(s, 101);
        assert!(c.prompt.is_none());
        assert_eq!(c.due[1], None);
    }
    #[test]
    fn quiet_exit_and_wake_have_no_backlog() {
        let mut c = Core::new(enabled(), 0);
        c.settings.quiet_hours.enabled = true;
        c.tick(1, 1320, None);
        assert!(c.quiet);
        c.tick(2, 480, None);
        assert_eq!(c.due[1], Some(1202));
        c.tick(10000, 720, None);
        assert!(c.prompt.is_none());
        assert_eq!(c.due[1], Some(11200));
        c.tick(2, 720, None);
        assert_eq!(c.due[1], Some(1202));
    }
    #[test]
    fn monotonic_deadlines_ignore_small_wall_adjustments_but_reset_after_sleep_or_regression() {
        let mut c = Core::new(enabled(), 0);
        c.observe_wall(1000, 0);
        c.observe_wall(1030, 1);
        assert_eq!(c.due[1], Some(1200));
        c.open("eyes", 1, false);
        c.observe_wall(5000, 2);
        assert_eq!(c.due[1], Some(1202));
        assert!(c.prompt.is_none());
        c.observe_wall(4999, 3);
        assert_eq!(c.due[1], Some(1203));
        c.settings.quiet_hours.enabled = true;
        c.tick(4, 1320, None);
        let due = c.due;
        c.tick(5, 1321, None);
        assert_eq!(c.due, due);
    }
    #[test]
    fn manual_wall_clock_corrections_rearm_monotonic_reminder_deadlines() {
        let mut spring = Core::new(enabled(), 0);
        spring.observe_wall(10_000, 0);
        spring.open("eyes", 1, false);
        spring.observe_wall(13_600, 2); // local wall clock advanced by one DST hour
        assert!(spring.prompt.is_none());
        assert_eq!(spring.due[1], Some(1202));

        let mut autumn = Core::new(enabled(), 0);
        autumn.observe_wall(13_600, 0);
        autumn.open("eyes", 1, false);
        autumn.observe_wall(10_000, 2); // local wall clock moved back by one DST hour
        assert!(autumn.prompt.is_none());
        assert_eq!(autumn.due[1], Some(1202));
    }
    #[test]
    fn quiet_hours_follow_local_minutes_across_daylight_saving_skips_and_repeats() {
        let mut spring = Core::new(enabled(), 0);
        spring.settings.quiet_hours.enabled = true;
        spring.settings.quiet_hours.start_minutes = 90; // 01:30
        spring.settings.quiet_hours.end_minutes = 210; // 03:30
        spring.tick(0, 119, None); // 01:59, immediately before the spring-forward gap
        assert!(spring.quiet);
        spring.tick(1, 180, None); // 03:00, after 02:00–02:59 was skipped
        assert!(spring.quiet);
        spring.tick(2, 210, None);
        assert!(!spring.quiet);

        let mut autumn = Core::new(enabled(), 0);
        autumn.settings.quiet_hours.enabled = true;
        autumn.settings.quiet_hours.start_minutes = 30; // 00:30
        autumn.settings.quiet_hours.end_minutes = 150; // 02:30
        autumn.tick(0, 119, None); // first 01:59 before clocks repeat
        assert!(autumn.quiet);
        autumn.tick(1, 60, None); // repeated 01:00 after the fall-back transition
        assert!(autumn.quiet);
        autumn.tick(2, 150, None);
        assert!(!autumn.quiet);
    }
    #[test]
    fn countdown_requires_completion_and_water_completes_immediately() {
        let mut c = Core::new(enabled(), 0);
        c.open("break", 1, false);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "start", 1).unwrap();
        assert!(c.action(&id, "done", 2).is_err());
        c.action(&id, "dismiss", 2).unwrap();
        c.open("water", 3, true);
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "start", 3).unwrap();
        assert_eq!(c.prompt.as_ref().unwrap().phase, "complete");
        c.action(&id, "done", 4).unwrap();
        assert!(c.prompt.is_none());
    }
    #[test]
    fn posture_requires_stable_calibrated_fresh_dwell_and_cooldown() {
        let mut s = Settings::default();
        s.quiet_hours.enabled = false;
        s.posture.enabled = true;
        s.posture.dwell_seconds = 5;
        let mut c = Core::new(s, 0);
        c.posture_after = 0;
        let mut m = MotionSnapshot {
            status: "ready".into(),
            calibrated: true,
            stable: true,
            relative_pitch_degrees: Some(16.0),
            relative_roll_degrees: Some(0.0),
        };
        for n in 1..5 {
            c.tick(n, 720, Some(&m));
        }
        assert!(c.prompt.is_none());
        m.status = "stale".into();
        c.tick(5, 720, Some(&m));
        m.status = "ready".into();
        for n in 6..=11 {
            c.tick(n, 720, Some(&m));
        }
        assert_eq!(c.prompt.as_ref().unwrap().kind, "posture");
        let id = c.prompt.as_ref().unwrap().id.clone();
        c.action(&id, "done", 11).unwrap();
        for n in 12..=20 {
            c.tick(n, 720, Some(&m));
        }
        assert!(c.prompt.is_none());
        m.relative_pitch_degrees = Some(f64::NAN);
        c.tick(21, 720, Some(&m));
        assert_eq!(c.dwell_since, None);
    }
    #[test]
    fn all_bounds_and_nested_unknown_fields_are_rejected() {
        for field in ["breaks", "eyes", "water"] {
            for (key, bad) in [
                ("intervalMinutes", 0),
                ("durationSeconds", 1000),
                ("snoozeMinutes", 0),
            ] {
                let mut value = serde_json::to_value(Settings::default()).unwrap();
                value[field][key] = bad.into();
                let s: Settings = serde_json::from_value(value).unwrap();
                assert!(s.validate().is_err());
            }
        }
        for (key, bad) in [
            ("dwellSeconds", 0),
            ("cooldownMinutes", 61),
            ("snoozeMinutes", 0),
        ] {
            let mut value = serde_json::to_value(Settings::default()).unwrap();
            value["posture"][key] = bad.into();
            assert!(serde_json::from_value::<Settings>(value)
                .unwrap()
                .validate()
                .is_err());
        }
        let mut s = Settings::default();
        s.version = 2;
        assert!(s.validate().is_err());
        s.version = 1;
        s.corner = "center".into();
        assert!(s.validate().is_err());
        s.corner = "top-left".into();
        s.quiet_hours.end_minutes = s.quiet_hours.start_minutes;
        assert!(s.validate().is_err());
        s.quiet_hours.end_minutes = 1440;
        assert!(s.validate().is_err());
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value["eyes"]["unknown"] = true.into();
        assert!(serde_json::from_value::<Settings>(value).is_err());
    }
    #[test]
    fn persistence_is_atomic_opt_in_and_reports_corruption() {
        let dir = std::env::temp_dir().join(format!(
            "officekit-ergonomics-test-{}",
            uuid::Uuid::new_v4()
        ));
        let path = dir.join("ergonomics-v1.json");
        assert!(load(&path).1.is_none());
        let mut s = enabled();
        s.posture.enabled = true;
        save(&path, &s).unwrap();
        let (loaded, error) = load(&path);
        assert!(error.is_none());
        assert!(loaded.posture.enabled);
        assert!(loaded.water.enabled);
        let before = fs::read(&path).unwrap();
        s.water.duration_seconds = 1;
        assert!(save(&path, &s).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        fs::write(&path, b"invalid").unwrap();
        let (loaded, error) = load(&path);
        assert!(error.is_some());
        assert!(!loaded.water.enabled);
        assert_eq!(fs::read(&path).unwrap(), b"invalid");
        fs::write(&path, vec![0; 16385]).unwrap();
        assert!(load(&path).1.is_some());
        let directory = dir.join("directory-settings");
        fs::create_dir(&directory).unwrap();
        assert!(load(&directory).1.unwrap().contains("regular file"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link = dir.join("settings-link");
            symlink(&path, &link).unwrap();
            assert!(load(&link).1.unwrap().contains("regular file"));
        }
        let not_dir = dir.join("not-directory");
        fs::write(&not_dir, b"file").unwrap();
        assert!(save(&not_dir.join("settings.json"), &Settings::default()).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_mascot_press_outlasts_the_hide_grace_for_reopen_events() {
        let long_ago = Instant::now() - COMPANION_HIDE_REOPEN_GRACE - Duration::from_secs(1);
        *LAST_COMPANION_HIDE.lock().unwrap() = Some(long_ago);
        *LAST_COMPANION_PRESS.lock().unwrap() = None;
        assert!(!companion_hid_recently());
        // End early, Done, Start and close all go through the same press note.
        note_companion_press();
        *LAST_COMPANION_HIDE.lock().unwrap() = Some(long_ago);
        assert!(companion_hid_recently());
        *LAST_COMPANION_PRESS.lock().unwrap() =
            Some(Instant::now() - COMPANION_PRESS_REOPEN_GRACE - Duration::from_secs(1));
        assert!(!companion_hid_recently());
    }

    fn rect(x: f64, y: f64, width: f64, height: f64) -> HitRect {
        HitRect {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn hit_areas_accept_bounded_finite_rects_and_reject_the_rest() {
        assert!(validate_hit_areas(&[]).is_ok());
        assert!(validate_hit_areas(&[rect(0.0, 0.0, 300.0, 460.0)]).is_ok());
        assert!(validate_hit_areas(&[rect(16.0, 20.0, 2000.0, 1.0)]).is_ok());
        assert!(validate_hit_areas(&vec![rect(0.0, 0.0, 1.0, 1.0); 16]).is_ok());
        assert!(validate_hit_areas(&vec![rect(0.0, 0.0, 1.0, 1.0); 17]).is_err());
        for bad in [
            rect(-1.0, 0.0, 10.0, 10.0),
            rect(0.0, -0.5, 10.0, 10.0),
            rect(f64::NAN, 0.0, 10.0, 10.0),
            rect(0.0, f64::INFINITY, 10.0, 10.0),
            rect(0.0, 0.0, 0.0, 10.0),
            rect(0.0, 0.0, 10.0, -3.0),
            rect(0.0, 0.0, 2000.5, 10.0),
            rect(0.0, 0.0, 10.0, f64::NAN),
        ] {
            assert!(validate_hit_areas(&[bad]).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn point_in_hit_areas_includes_top_left_edges_and_excludes_the_far_edges() {
        let areas = [rect(10.0, 20.0, 100.0, 50.0)];
        assert!(point_in_hit_areas(10.0, 20.0, &areas));
        assert!(point_in_hit_areas(60.0, 45.0, &areas));
        assert!(!point_in_hit_areas(110.0, 45.0, &areas));
        assert!(!point_in_hit_areas(60.0, 70.0, &areas));
        assert!(!point_in_hit_areas(9.9, 45.0, &areas));
        assert!(!point_in_hit_areas(60.0, 19.9, &areas));
        assert!(!point_in_hit_areas(f64::NAN, 45.0, &areas));
        let two = [rect(0.0, 0.0, 10.0, 10.0), rect(190.0, 190.0, 20.0, 20.0)];
        assert!(point_in_hit_areas(200.0, 200.0, &two));
        assert!(!point_in_hit_areas(100.0, 100.0, &two));
        assert!(!point_in_hit_areas(60.0, 45.0, &[]));
    }

    #[test]
    fn companion_ignores_clicks_only_outside_reported_areas_and_fails_open() {
        let areas = [rect(0.0, 0.0, 100.0, 100.0)];
        assert!(!companion_should_ignore(Some((50.0, 50.0)), Some(&areas)));
        assert!(companion_should_ignore(Some((150.0, 50.0)), Some(&areas)));
        // Nothing reported yet, or no cursor reading: the window stays clickable so Close always works.
        assert!(!companion_should_ignore(Some((150.0, 50.0)), None));
        assert!(!companion_should_ignore(None, Some(&areas)));
    }

    #[test]
    fn an_empty_report_lets_clicks_through_the_whole_window() {
        // One area reported, then cleared: nothing shown takes clicks any more.
        let one = [rect(0.0, 0.0, 100.0, 100.0)];
        assert!(!companion_should_ignore(Some((50.0, 50.0)), Some(&one)));
        assert!(companion_should_ignore(Some((50.0, 50.0)), Some(&[])));
    }

    #[test]
    fn cursor_is_converted_to_window_css_pixels() {
        // Physical cursor (300, 400) with the window at (100, 200) on a 2x display is (100, 100) CSS px.
        assert_eq!(
            window_local_point((300.0, 400.0), 2.0, (100, 200), 2.0),
            Some((100.0, 100.0))
        );
        assert_eq!(
            window_local_point((100.0, 200.0), 1.0, (100, 200), 1.0),
            Some((0.0, 0.0))
        );
        // A display scale that cannot be used gives no point, so the window stays clickable.
        assert_eq!(window_local_point((1.0, 1.0), 0.0, (0, 0), 1.0), None);
        assert_eq!(window_local_point((1.0, 1.0), 1.0, (0, 0), f64::NAN), None);
    }

    #[test]
    fn a_window_on_a_display_with_another_scale_gets_the_right_point() {
        // Primary display 2x, companion on a 1x external display. The cursor sits at (1700, 300) points and
        // the window's origin at (1600, 200) points: 100 points in on each axis.
        // tao reports the cursor at the primary scale (3400, 600) and the origin at the window's (1600, 200).
        assert_eq!(
            window_local_point((3400.0, 600.0), 2.0, (1600, 200), 1.0),
            Some((100.0, 100.0))
        );
        // The old single-scale conversion would have put it at (900, 200), far outside the card.
        assert_ne!(
            window_local_point((3400.0, 600.0), 1.0, (1600, 200), 1.0),
            Some((100.0, 100.0))
        );
    }

    #[test]
    fn an_unknown_microphone_state_keeps_a_wellness_reminder_a_corner_card() {
        // The state could not be read: it is not "free", so the reminder must not take the full screen.
        let settings = Settings::default();
        assert_eq!(wellness_presentation(&settings, false, true), "corner");
        assert_eq!(wellness_presentation(&settings, false, false), "full");
        assert_eq!(wellness_presentation(&settings, true, false), "corner");
    }

    #[test]
    fn every_press_on_a_reminder_returns_to_the_app_in_use_not_only_the_first() {
        // The reminder's shown / tick / press steps, with OfficeKit (100), Safari (200) and Notes (300). On the Mac
        // these run through remember_frontmost_app, note_front_app_while_shown and return_to_previous_app.
        const OWN: i32 = 100;
        const SAFARI: i32 = 200;
        const NOTES: i32 = 300;
        // A reminder appears over Safari. Start break, then ✕ during the countdown: both presses activate
        // OfficeKit, so both hand the person back to Safari. The first press used to clear it.
        record_front_app(SAFARI, OWN, true);
        assert_eq!(previous_app_for_return(), SAFARI, "first press");
        record_front_app(OWN, OWN, false); // the tick after the press: OfficeKit is in front
        assert_eq!(previous_app_for_return(), SAFARI, "second press");
        // The person moves to Notes while the reminder is still up: a press returns there.
        record_front_app(NOTES, OWN, false);
        assert_eq!(previous_app_for_return(), NOTES);
        // A later reminder appears while the person works in OfficeKit: nothing comes back, not Notes from before.
        record_front_app(OWN, OWN, true);
        assert_eq!(previous_app_for_return(), 0, "stays in OfficeKit");
        record_front_app(OWN, OWN, false);
        assert_eq!(previous_app_for_return(), 0);
        // The front app could not be read when it appeared: no stale app either.
        record_front_app(SAFARI, OWN, true);
        record_front_app(0, OWN, true);
        assert_eq!(previous_app_for_return(), 0);
        // A call reminder over Zoom (Safari here), then Coach me: the press puts OfficeKit in front and the Live
        // Workspace appears. It keeps Zoom, so Done there returns to the call (CodeRabbit on #131).
        record_on_appearance(SAFARI, OWN, false);
        record_on_appearance(OWN, OWN, true);
        assert_eq!(
            previous_app_for_return(),
            SAFARI,
            "Coach me keeps the call app"
        );
        // The read fails right after a press: no stale app, even inside the 5 s.
        record_on_appearance(0, 0, true);
        assert_eq!(
            previous_app_for_return(),
            0,
            "a failed read after a press records none"
        );
        // Opened on its own while the person works in OfficeKit, it still records none.
        record_on_appearance(OWN, OWN, false);
        assert_eq!(previous_app_for_return(), 0);
    }

    #[test]
    fn the_pill_sits_centred_under_the_menu_bar_on_any_display_and_scale() {
        // A 1512 pt wide built-in display whose work area starts under a 37 pt menu bar.
        assert_eq!(pill_box(0, 37, 1512, 1.0), (596, 37, 320, 64));
        // The same at 2x: physical pixels.
        assert_eq!(pill_box(0, 74, 3024, 2.0), (1192, 74, 640, 128));
        // A second display to the right with its own origin.
        assert_eq!(pill_box(3024, 50, 2560, 2.0), (3024 + 960, 50, 640, 128));
        // A work area narrower than the window never moves it left of the display.
        assert_eq!(pill_box(10, 0, 200, 1.0), (10, 0, 320, 64));
    }

    #[test]
    fn the_warning_before_a_break_is_the_pill_in_every_style_and_the_break_keeps_its_style() {
        let prompt = |kind: &str, phase: &str| Prompt {
            id: format!("{phase}-{kind}"),
            kind: kind.into(),
            phase: phase.into(),
            remaining_seconds: Some(100),
            preview: false,
            record_offer: false,
            call_app: None,
            deadline: 0,
        };
        let mut settings = Settings::default();
        for style in ["full", "side", "corner"] {
            settings.reminder_style = style.into();
            for kind in KINDS {
                // The teaser is the pill whatever the style or the microphone state.
                for (busy, unknown) in [(false, false), (true, false), (false, true)] {
                    assert_eq!(
                        prompt_presentation(
                            Some(&prompt(kind, "teaser")),
                            &settings,
                            busy,
                            unknown
                        ),
                        "pill",
                        "{style} {kind} teaser"
                    );
                }
                // Once it is due, the reminder takes the chosen style, as before.
                assert_eq!(
                    prompt_presentation(Some(&prompt(kind, "ready")), &settings, false, false),
                    style
                );
            }
            // Meeting and call prompts stay the corner card.
            for kind in ["meeting", "call"] {
                assert_eq!(
                    prompt_presentation(Some(&prompt(kind, "ready")), &settings, false, false),
                    "corner"
                );
            }
        }
    }

    #[test]
    fn a_busy_microphone_with_off_hides_only_the_wellness_reminder() {
        let mut snapshot =
            Core::new(Settings::default(), 0).snapshot(0, headphone_motion::snapshot());
        snapshot.mic_busy = true;
        snapshot.settings.mic_use = "off".into();
        snapshot.prompt = Some(Prompt {
            id: "eye".into(),
            kind: "eye".into(),
            phase: "ready".into(),
            remaining_seconds: None,
            preview: false,
            record_offer: false,
            call_app: None,
            deadline: 0,
        });
        assert!(wellness_hidden(&snapshot), "a break prompt is hidden");
        snapshot.prompt.as_mut().unwrap().kind = "call".into();
        assert!(!wellness_hidden(&snapshot), "a call offer is never hidden");
        snapshot.prompt.as_mut().unwrap().kind = "meeting".into();
        assert!(!wellness_hidden(&snapshot), "a meeting is never hidden");
        snapshot.mic_busy = false;
        snapshot.prompt.as_mut().unwrap().kind = "eye".into();
        assert!(
            !wellness_hidden(&snapshot),
            "a free microphone hides nothing"
        );
    }

    #[test]
    fn the_microphone_in_use_turns_full_screen_into_the_corner_card() {
        let mut settings = Settings::default();
        assert_eq!(
            presentation(&settings, false),
            "full",
            "the default is full screen"
        );
        assert_eq!(
            presentation(&settings, true),
            "corner",
            "a busy microphone never covers the screen"
        );
        settings.reminder_style = "side".into();
        assert_eq!(presentation(&settings, false), "side");
        assert_eq!(presentation(&settings, true), "corner");
        settings.reminder_style = "corner".into();
        assert_eq!(presentation(&settings, false), "corner");
    }

    #[test]
    fn a_settings_file_from_before_the_style_still_loads_with_the_defaults() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        let map = value.as_object_mut().unwrap();
        map.remove("reminderStyle");
        map.remove("micUse");
        let loaded: Settings = serde_json::from_value(value).unwrap();
        assert_eq!(loaded.reminder_style, "full");
        assert_eq!(loaded.mic_use, "corner");
    }

    #[test]
    fn an_unknown_style_or_microphone_choice_is_refused() {
        let mut settings = Settings::default();
        settings.reminder_style = "banner".into();
        assert!(settings.validate().is_err());
        settings.reminder_style = "full".into();
        settings.mic_use = "always".into();
        assert!(settings.validate().is_err());
        settings.mic_use = "off".into();
        assert!(settings.validate().is_ok());
    }
}
